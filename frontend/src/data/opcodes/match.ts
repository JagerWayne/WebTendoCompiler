// Pure line parser and addressing-mode matcher. No editor or React code here.
import { PLATFORMS, type System } from '../../../../shared/platforms';
import { DIRECTIVES } from './directives';
import type { CpuSet, Form, Op } from './types';

export type Parsed = { mnemonic: string; from: number; to: number; end: number; operands: string[] };
export type Match = { op: Op; matched: number[]; note?: string; directive: boolean };

/** Which assembler's directive list applies: ca65 for the 6502 family, RGBDS for SM83, GNU as for the rest. */
export const toolchain = (system: System) => {
  const mode = PLATFORMS[system].syntaxMode;
  return mode === 'sm83' ? 'rgbds' : mode === '6502' || mode === '65816' ? 'ca65' : 'gas';
};

/** Blanks out comments and string contents, keeping every column where it was. */
function clean(line: string, system: System): string {
  const out = [...line];
  let quote = '';
  for (let i = 0; i < out.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === '\\') { out[i] = out[i + 1] = '_'; i++; continue; }
      if (c === quote) quote = '';
      else out[i] = '_';
      continue;
    }
    if (c === '"') { quote = c; continue; }
    const mode = PLATFORMS[system].syntaxMode;
    const comment = mode === 'arm'
      ? c === '@' || (c === '/' && (line[i + 1] === '/' || line[i + 1] === '*'))
      : mode === 'mips' || mode === 'v810' || mode === 'ppc' ? c === '#'
      : mode === 'aarch64' ? c === '/' && line[i + 1] === '/'
      : c === ';' || (c === '/' && line[i + 1] === '/');
    if (comment) return out.slice(0, i).join('');
  }
  return out.join('');
}

function splitOperands(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if ((c === ',' && !depth) || i === text.length) {
      const part = text.slice(start, i).trim();
      if (part) out.push(part);
      start = i + 1;
    }
  }
  return out;
}

/** Finds the instruction or directive on a line, skipping labels. */
export function parseLine(line: string, system: System): Parsed | null {
  const code = clean(line, system);
  // ca65 ":" unnamed labels, "name:", RGBDS ".local:" / "name::", GAS "1:".
  const label = /^\s*(?:[.@]?[\w.$]*::?)(?=\s|$|\.)\s*/;
  let from = code.match(/^\s*/)![0].length;
  for (let m; (m = code.slice(from).match(label)); ) from += m[0].length;
  const rest = code.slice(from);
  const word = rest.match(/^\.?[A-Za-z_][\w.]*/)?.[0];
  if (!word) return null;
  // RGBDS local labels may omit the colon.
  if (toolchain(system) === 'rgbds' && word.startsWith('.')) return null;
  return {
    mnemonic: word.toLowerCase(), from, to: from + word.length, end: code.trimEnd().length,
    operands: splitOperands(rest.slice(word.length)),
  };
}

// ---- SM83 ----
const SM83_REG = /^(a|b|c|d|e|h|l|af|bc|de|hl|sp|nz|z|nc)$/;
function sm83Kind(text: string, isForm: boolean): string {
  const s = text.toLowerCase().replace(/\s+/g, '');
  if (SM83_REG.test(s)) return s;
  if (/^\[(hli|hl\+)\]$/.test(s)) return '[hl+]';
  if (/^\[(hld|hl-)\]$/.test(s)) return '[hl-]';
  if (/^\[(hl|bc|de|c)\]$/.test(s)) return s;
  if (s === '[$ff00+c]') return '[c]';
  if (s.startsWith('sp+') || s.startsWith('sp-')) return 'sp+';
  if (s.startsWith('[')) return '[n]';
  if (isForm && /^\$?[0-9a-f]{1,2}$/.test(s) && !/^(n8|e8)$/.test(s)) return `=${parseInt(s.replace('$', ''), 16)}`;
  return 'n';
}

const number = (s: string) => (s.startsWith('$') ? parseInt(s.slice(1), 16) : s.startsWith('%') ? parseInt(s.slice(1), 2) : Number(s));

function matchSm83(op: Op, p: Parsed): number[] {
  let written = p.operands;
  if (/^(add|adc|sub|sbc|and|xor|or|cp)$/.test(p.mnemonic) && written.length === 1) written = ['a', ...written];
  let name = p.mnemonic;
  if (name === 'ldi' || name === 'ldd') {
    written = written.map((o) => (o.replace(/\s/g, '').toLowerCase() === '[hl]' ? `[hl${name === 'ldi' ? '+' : '-'}]` : o));
    name = 'ld';
  }
  const kinds = written.map((o) => sm83Kind(o, false));
  const found: number[] = [];
  op.forms.forEach((f, i) => {
    const want = splitOperands(f.syntax.slice(f.syntax.indexOf(' ') + 1 || f.syntax.length)).map((o) => sm83Kind(o, true));
    if (want.length === kinds.length && want.every((w, k) => w === kinds[k] || (w.startsWith('=') && number(written[k]) === Number(w.slice(1))))) found.push(i);
  });
  return found;
}

// ---- 6502 / 65816 ----
type Size = 'zp' | 'abs' | 'long';

/** How wide is this address? null when the file does not say. */
function sizeOf(expr: string, lines: string[]): Size | null {
  const forced = expr.match(/^([zaf]):/i)?.[1].toLowerCase();
  if (forced) return forced === 'z' ? 'zp' : forced === 'a' ? 'abs' : 'long';
  const literal = expr.match(/^\$([0-9a-f]+)/i)?.[1];
  if (literal) return literal.length <= 2 ? 'zp' : literal.length <= 4 ? 'abs' : 'long';
  if (/^\d+$/.test(expr)) return Number(expr) < 256 ? 'zp' : 'abs';
  const name = expr.match(/^[A-Za-z_]\w*/)?.[0];
  if (!name) return null;
  let segment = 'CODE';
  for (const line of lines) {
    const seg = line.match(/^\s*\.(?:segment\s+"(\w+)"|(zeropage))/i);
    if (seg) segment = (seg[1] ?? seg[2]).toUpperCase();
    else if (new RegExp(`^\\s*${name}\\s*:=?`).test(line) && !line.includes(':=')) return segment === 'ZEROPAGE' ? 'zp' : 'abs';
    const equ = line.match(new RegExp(`^\\s*${name}\\s*:?=\\s*\\$([0-9a-f]+)`, 'i'));
    if (equ) return equ[1].length <= 2 ? 'zp' : 'abs';
  }
  return null;
}

function match65(op: Op, p: Parsed, lines: string[], wide: boolean): { matched: number[]; note?: string } {
  const text = p.operands.join(',').replace(/\s+/g, '');
  const sized = (expr: string, names: Record<Size, string>) => {
    const size = sizeOf(expr, lines);
    return size ? [names[size]] : [names.zp, names.abs];
  };
  const dp = wide ? 'direct page' : 'zero page';
  let modes: string[];
  let m: RegExpMatchArray | null;
  if (!text) modes = ['implied', 'accumulator'];
  else if (/^a$/i.test(text)) modes = ['accumulator'];
  else if (p.mnemonic === 'mvn' || p.mnemonic === 'mvp') modes = ['block move'];
  else if (text.startsWith('#')) modes = ['immediate', 'immediate (8-bit)', 'immediate (M width)', 'immediate (X width)'];
  else if (/^\(.*,s\),y$/i.test(text)) modes = ['(stack relative),Y'];
  else if ((m = text.match(/^\((.*),x\)$/i))) modes = wide && /^(jmp|jsr)$/.test(p.mnemonic) ? ['(absolute,X)'] : [wide ? '(direct,X)' : '(indirect,X)'];
  else if (/^\(.*\),y$/i.test(text)) modes = [wide ? '(direct),Y' : '(indirect),Y'];
  else if (/^\(.*\)$/.test(text)) modes = wide ? (/^(jmp)$/.test(p.mnemonic) ? ['(absolute)'] : ['(direct)']) : ['indirect'];
  else if (/^\[.*\],y$/i.test(text)) modes = ['[direct long],Y'];
  else if (/^\[.*\]$/.test(text)) modes = p.mnemonic.startsWith('j') ? ['[absolute long]'] : ['[direct long]'];
  else if (/,s$/i.test(text)) modes = ['stack relative'];
  else if (op.forms.some((f) => f.mode.startsWith('relative'))) modes = ['relative', 'relative long'];
  else if ((m = text.match(/^(.*),([xy])$/i))) {
    const r = m[2].toUpperCase();
    modes = sized(m[1], { zp: `${dp},${r}`, abs: `absolute,${r}`, long: `absolute long,${r}` });
  } else if (/^(jmp|jsr|jml|jsl)$/.test(p.mnemonic)) modes = p.mnemonic === 'jml' || p.mnemonic === 'jsl' ? ['absolute long'] : ['absolute'];
  else if (p.mnemonic === 'pea') modes = ['push absolute'];
  else modes = sized(text, { zp: dp, abs: 'absolute', long: 'absolute long' });

  const pick = () => op.forms.flatMap((f, i) => (modes.includes(f.mode) ? [i] : []));
  let matched = pick();
  // A size the mnemonic lacks (e.g. no zero-page form) falls back to the one it has.
  if (!matched.length && modes.length === 1 && modes[0].startsWith(dp)) {
    modes = [modes[0].replace(dp, 'absolute')];
    matched = pick();
  }
  const note = matched.length > 1 && text && !text.startsWith('#') ? 'Size depends on where the symbol lives' : undefined;
  return { matched, note };
}

/** Accumulator and index widths at a line, from the closest preceding directives or REP/SEP. */
function widths(lines: string[]): string {
  let m = 8, x = 8;
  for (const line of lines) {
    const d = line.match(/^\s*\.([ai])(8|16)\b/i);
    if (d) d[1].toLowerCase() === 'a' ? (m = +d[2]) : (x = +d[2]);
    const r = line.match(/^\s*(rep|sep)\s+#\$([0-9a-f]+)/i);
    if (r) {
      const bits = parseInt(r[2], 16), w = r[1].toLowerCase() === 'rep' ? 16 : 8;
      if (bits & 0x20) m = w;
      if (bits & 0x10) x = w;
    }
  }
  return `Inferred here: A is ${m}-bit, X/Y are ${x}-bit`;
}

// ---- ARM ----
const armShape = (o: string) => {
  const s = o.trim().toLowerCase();
  if (s.startsWith('#')) return '#';
  if (s.startsWith('=')) return '=';
  if (s.startsWith('[')) return s.endsWith(']') || s.endsWith('!') ? '[' : '[';
  if (s.startsWith('{')) return '{';
  if (/^(sp)!?$/.test(s)) return 'sp';
  if (/^pc$/.test(s)) return 'pc';
  if (/^(r\d+|lr|ip|fp|sl|r[dnms]!?|rdlo|rdhi)!?$/.test(s)) return 'r';
  return 'x';
};

function matchArm(op: Op, p: Parsed, lines: string[]): { matched: number[]; note?: string } {
  let state: 'arm' | 'thumb' = 'thumb';
  for (const line of lines) {
    if (/^\s*\.(arm\b|code\s+32)/.test(line)) state = 'arm';
    else if (/^\s*\.(thumb\b|code\s+16)/.test(line)) state = 'thumb';
  }
  const size = p.mnemonic.startsWith(op.mnemonic) ? p.mnemonic.slice(op.mnemonic.length).match(/sb|sh|b|h/)?.[0] ?? '' : '';
  const written = p.operands.map(armShape);
  let best: number[] = [];
  let top = -1;
  op.forms.forEach((f, i) => {
    if (f.state !== state) return;
    const sample = parseLine(f.sample!, 'gba')!;
    if ((op.mnemonic === 'ldr' || op.mnemonic === 'str') && sample.mnemonic.slice(3) !== size) return;
    const want = sample.operands.map(armShape);
    let score = want.length === written.length ? 1 : 0;
    written.forEach((w, k) => (score += want[k] === w ? 2 : (w === 'sp' || w === 'pc') && want[k] === 'r' ? 1 : 0));
    // Prefer the form whose bracket contents match, e.g. [r1, r2] against [r1, #4].
    const inside = (s: string) => (s.match(/\[[^\]]*\]/)?.[0] ?? '').replace(/r\d+/g, 'r').replace(/#-?\w+/g, '#').replace(/\s/g, '');
    if (inside(p.operands.join(',')) === inside(sample.operands.join(','))) score += 1;
    if (score > top) [best, top] = [[i], score];
    else if (score === top) best.push(i);
  });
  return { matched: best, note: `${state === 'arm' ? 'ARM' : 'Thumb'} state here` };
}

/** Resolves a parsed line against a CPU set. `before` is the file up to and including the line. */
export function lookup(set: CpuSet, system: System, parsed: Parsed, before: string[], all: string[] = before): Match | null {
  const tool = toolchain(system);
  const directive = DIRECTIVES[tool].get(parsed.mnemonic);
  if (directive) return { op: directive, matched: [], directive: true };
  // ".n" and ".w" only force the Thumb encoding width.
  const mode = PLATFORMS[system].syntaxMode;
  const op = set.ops.get(mode === 'arm' ? parsed.mnemonic.replace(/\.[nw]$/, '') : parsed.mnemonic);
  if (!op) return null;
  if (mode === 'sm83') return { op, matched: matchSm83(op, parsed), directive: false };
  if (mode === 'arm') return { op, ...matchArm(op, parsed, before), directive: false };
  // No operand matcher yet for these CPUs: show the first encoding.
  if (mode !== '6502' && mode !== '65816') return { op, matched: op.forms.length ? [0] : [], note: 'Encoding shown is the first listed', directive: false };
  const r = match65(op, parsed, all, system === 'snes');
  const usesWidth = system === 'snes' && r.matched.some((i) => /[MX]/.test(op.forms[i].bytes + op.forms[i].cycles));
  return { op, matched: r.matched, note: [r.note, usesWidth ? widths(before) : ''].filter(Boolean).join('. ') || undefined, directive: false };
}

/** Form indexes are the same for every caller, so tables can highlight them directly. */
export const matchedForms = (m: Match): Form[] => m.matched.map((i) => m.op.forms[i]);
