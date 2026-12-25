// Quote-aware flag tokenizer and per-toolchain allowlist. The backend enforces it; the UI shows the same errors inline.
export type Toolchain = 'ca65' | 'rgbds' | 'gbdk' | 'gcc';
export type FlagKind = 'compile' | 'link';
export type FlagProblem = { flag: string; reason: string };

export const toolchainFor = (system: string, projectToolchain?: string): Toolchain =>
  system === 'nes' || system === 'snes' ? 'ca65'
    : system === 'pocket' || system === 'megaduck' ? 'gbdk'
    : system === 'gb' || system === 'gbc' ? (projectToolchain === 'gbdk' ? 'gbdk' : 'rgbds')
    : 'gcc';

export const QUICK_FLAGS: Record<Toolchain, string[]> = {
  ca65: ['-DDEBUG=1', '-g', '-W2'],
  rgbds: ['-DDEBUG=1', '-Wall'],
  gbdk: ['-DDEBUG', '-Wf--opt-code-speed', '-debug'],
  gcc: ['-DDEBUG', '-O2', '-Wall'],
};

/** Splits like a shell would, without running one. A backslash escapes only a space, a quote or a backslash. */
export function tokenize(input: string): string[] {
  const out: string[] = [];
  let word: string | null = null;
  let quote = '';
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === '\\' && quote !== "'" && ' "\'\\'.includes(input[i + 1] || 'x')) word = (word ?? '') + input[++i];
    else if (quote) {
      if (c === quote) quote = '';
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      word ??= '';
    } else if (/\s/.test(c)) {
      if (word !== null) out.push(word);
      word = null;
    } else word = (word ?? '') + c;
  }
  if (quote) throw new Error(`Unclosed ${quote} quote`);
  if (word !== null) out.push(word);
  return out;
}

// Relative and below the build folder: every part is "." or a plain name, so no "..", drive, root or "@".
const insidePath = (p: string) => p.split(/[\\/]/).every((part) => part === '.' || /^\w[\w .\-()+]*$/.test(part));
const NUMBER = '(0x[0-9A-Fa-f]+|\\d+)';
const matches = (value: string, ...res: (RegExp | string)[]) => res.some((r) => new RegExp(r).test(value));

/** gcc: every comma-separated part of -Wl, / -Wa, must itself be allowed. */
function badPart(prefix: '-Wl,' | '-Wa,', payload: string): string | null {
  const parts = payload.split(',');
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p === '--defsym' && matches(parts[i + 1] ?? '', `^\\w+=${NUMBER}$`)) i++;
    else if (matches(p, `^--defsym=\\w+=${NUMBER}$`)) continue;
    else if (
      prefix === '-Wl,'
        ? !matches(p, /^--(no-)?(gc-sections|relax|undefined|fatal-warnings)$/, /^--(print-memory-usage|print-gc-sections|no-warn-rwx-segments|cref|stats)$/, /^--(wrap|undefined)=\w+$/)
        : !matches(p, /^-m(cpu|arch|fpu|float-abi)=[\w.+-]+$/, /^-m(thumb|arm|thumb-interwork)$/, /^--(fatal-warnings|warn|gdwarf-[2-5])$/, /^-g$/)
    )
      return p || '(empty)';
  }
  return null;
}

// lcc passes these payloads on to another program as one argument.
const LCC: Record<string, RegExp[]> = {
  f: [/^--(opt-code-speed|opt-code-size|fverbose-asm|Werror|fsigned-char|debug|less-pedantic)$/, /^--max-allocs-per-node\d+$/, /^-[DU]\w+(=[\w.+-]*)?$/],
  a: [/^-[gjlsw]$/],
  l: [/^-[mjwu]$/, new RegExp(`^-[gb]\\w+=${NUMBER}$`), new RegExp(`^-y[toaps]${NUMBER}$`)],
  m: [new RegExp(`^-y[a-zA-Z](${NUMBER}|\\w{0,16})$`)],
};

/** Returns why one flag is refused, or null. `value` is the next token when the flag takes a separate one. */
function check(chain: Toolchain, kind: FlagKind, flag: string, value: string | undefined): { used: number; reason: string | null } {
  const ok = { used: 1, reason: null };
  const no = (reason: string, used = 1) => ({ used, reason });
  if (/[\x00-\x1f]/.test(flag)) return no('control characters are not allowed');
  if (flag.startsWith('@')) return no('response files are not allowed');

  // Flags that take a value, attached or as the next word.
  const define = chain === 'gbdk' ? /^\w+(=[\w.+-]*)?$/ : /^\w+(=.*)?$/;
  const takes: [RegExp, boolean, (v: string) => boolean, string][] = [
    [/^(-D|--define=?)(.*)$/, chain !== 'gbdk' || kind === 'compile', (v) => define.test(v), chain === 'gbdk' ? 'use NAME or NAME=value without spaces or quotes' : 'use NAME or NAME=value'],
    [/^(-U)(.*)$/, chain === 'gcc' || chain === 'gbdk', (v) => /^\w+$/.test(v), 'use a plain name'],
    [/^(-I|--include-dir=?)(.*)$/, chain !== 'gbdk' ? kind === 'compile' || chain === 'gcc' : true, insidePath, 'the folder must be inside the project'],
  ];
  if (chain === 'rgbds') takes.push([/^(-p)(.*)$/, true, (v) => matches(v, `^${NUMBER}$`), 'use a number']);
  for (const [re, allowed, valid, reason] of takes) {
    const m = allowed ? flag.match(re) : null;
    if (!m) continue;
    const attached = m[2];
    const v = attached || value;
    const used = attached ? 1 : 2;
    return v !== undefined && valid(v) ? { used, reason: null } : no(v === undefined ? 'needs a value' : reason, used);
  }

  if (chain === 'ca65') {
    if (kind === 'compile' && matches(flag, /^-(g|s|v|U|W[0-2])$/, /^--(debug-info|smart|auto-import)$/)) return ok;
    if (kind === 'link' && matches(flag, /^-(v|vm)$/)) return ok;
  } else if (chain === 'rgbds') {
    if (kind === 'compile' && matches(flag, /^-W(no-|error=)?[\w-]*(=\d)?$/)) return ok;
    if (kind === 'link' && matches(flag, /^-[dtwx]$/, /^-W(no-|error=)?[\w-]*$/)) return ok;
  } else if (chain === 'gbdk') {
    if (matches(flag, /^-(v|debug|autobank)$/)) return ok;
    const m = flag.match(/^-W([falm])(.*)$/);
    if (m) return matches(m[2], ...LCC[m[1]]) ? ok : no(`"${m[2] || '(empty)'}" is not allowed after -W${m[1]}`);
  } else {
    const prefix = flag.slice(0, 4);
    if (prefix === '-Wl,' || prefix === '-Wa,') {
      const bad = badPart(prefix, flag.slice(4));
      return bad === null ? ok : no(`"${bad}" is not allowed after ${prefix}`);
    }
    if (flag.startsWith('-Wp,')) return no('preprocessor pass-through is not allowed');
    if (matches(flag, /^-f(plugin|dump|profile|auto-profile|opt-info|callgraph|diagnostics|use-ld|compare|file|debug-prefix|macro-prefix)/)) return no('this -f option can load code or name a file');
    if (matches(flag, /^-O([0-3sgz]|fast)?$/, /^-g(\d|gdb\d?|dwarf(-\d)?)?$/, /^-std=[\w+]+$/, /^-pedantic(-errors)?$/, /^-l\w+$/,
      /^-[Wmf][\w-]+(=[\w,.+-]+)?$/)) return ok;
  }
  return no('not on the allowed list for this toolchain');
}

export function checkFlags(chain: Toolchain, kind: FlagKind, flags: string[]): FlagProblem[] {
  const problems: FlagProblem[] = [];
  for (let i = 0; i < flags.length; ) {
    const { used, reason } = check(chain, kind, flags[i], flags[i + 1]);
    if (reason) problems.push({ flag: flags.slice(i, i + used).join(' '), reason });
    i += used;
  }
  return problems;
}
