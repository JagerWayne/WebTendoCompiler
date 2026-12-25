// Self-check for flag parsing and the GBDK build path. Usage: runtime\bun\bun.exe backend\check-flags.ts
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { checkFlags, tokenize, type FlagKind, type Toolchain } from '../shared/argv';
import { BUILDS, installed, ROOT, type System } from './common';
import { compile, FlagError, type CompileRequest } from './compile';

let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failed++;
};
const same = (input: string, want: string[]) => check(JSON.stringify(tokenize(input)) === JSON.stringify(want), `tokenize ${input}`);

same(`-DNAME="hello world"  -I 'my dir' a\\ b`, ['-DNAME=hello world', '-I', 'my dir', 'a b']);
same(`-DQ=\\"x\\" -Isub\\dir -DE=""`, ['-DQ="x"', '-Isub\\dir', '-DE=']);
try { tokenize('-D"open'); check(false, 'unclosed quote throws'); } catch { check(true, 'unclosed quote throws'); }

const rule = (chain: Toolchain, kind: FlagKind, text: string, allowed: boolean) =>
  check((checkFlags(chain, kind, tokenize(text)).length === 0) === allowed, `${chain} ${kind} ${allowed ? 'allows' : 'rejects'} ${text}`);

for (const f of ['-DDEBUG -O2 -Wall', '-D "MSG=a b" -I. -I ./inc --include-dir=inc', '-fno-builtin -fmax-errors=5 -mcpu=arm7tdmi -g3 -std=c99', '-Wl,--gc-sections,--defsym,STACK=0x100', '-Wa,-mthumb'])
  rule('gcc', 'compile', f, true);
for (const f of [
  '-o x', '--output=x', '@args', '-I..', '-I ../x', '-I/etc', '-IC:\\x', '-I @x', '-fplugin=a.so', '-fdump-tree-all', '-fprofile-use=x', '-ffile-prefix-map=a=b',
  '-Wl,-o,out', '-Wl,-Map=x.map', '-Wl,-T,x.ld', '-Wl,@f', '-Wl,--gc-sections,-o,x', '-Wa,@f', '-Wa,-a=list', '-Wp,-MD,x', '-specs=x', '-wrapper x', '-B.', '-Xlinker -o', '-MF x',
]) rule('gcc', 'compile', f, false);
rule('ca65', 'compile', '-D DEBUG=1 -I inc -g -W2', true);
rule('ca65', 'compile', '-l list.txt', false);
rule('ca65', 'link', '-DSTART=0x8000 -v', true);
for (const f of ['-m map', '-o x', '-C other.cfg', '-Ln labels', '--dbgfile x']) rule('ca65', 'link', f, false);
rule('rgbds', 'compile', '-DDEBUG -Wall -I inc -p 0xFF', true);
rule('rgbds', 'compile', '-M deps', false);
rule('rgbds', 'link', '-d -t -w', true);
for (const f of ['-O overlay.gb', '-o x', '-n x.sym', '-m x.map']) rule('rgbds', 'link', f, false);
rule('gbdk', 'compile', '-DDEBUG -Wf--max-allocs-per-node50000 -Wa-l -Wl-yt0x1B -Wm-yt2 -debug', true);
rule('gbdk', 'link', '-Wl-m -Wl-g_shadow_OAM=0xC000 -Wm-ynGAME', true);
for (const f of ['-o x', '-DX="a -o b"', '-Wf-o../x', '-Wa-o', '-Wl-k/lib', '-Wm-ypfile:0=1', '-Wp-x', '-tempdir=x', '-B.', '-I../x', '-msm83:ap'])
  rule('gbdk', 'compile', f, false);

const built: string[] = [];
const build = async (request: CompileRequest) => {
  const lines: string[] = [];
  try {
    const r = await compile(request, (l) => void lines.push(l));
    built.push(r.jobId);
    if (!r.ok) console.log(lines.join('\n'));
    return { r, lines };
  } catch (e) {
    return { error: e as Error, lines };
  }
};
const template = (system: System, name: string) => ({ system, projectDir: join(ROOT, 'templates', name) });

const bad = await build({ ...template('gba', 'gba'), asFlags: ['-DOK', '-Wl,-o,evil'], ldFlags: ['-I../..'] });
check(
  bad.error instanceof FlagError && bad.error.flags.map((f) => `${f.field} ${f.flag}`).join() === 'asFlags -Wl,-o,evil,ldFlags -I../..',
  'compile() names each rejected flag and its field',
);
const gba = await build({ ...template('gba', 'gba'), asFlags: ['-DMSG=two words', '-DDEBUG', '-O2', '-Wall', '-I', '.'], ldFlags: ['-Wl,--gc-sections'] });
check(!!gba.r?.ok, 'gba builds with several flags, one containing a space');

if (installed().gbdk) {
  for (const [system, cgb] of [['gb', 0x00], ['gbc', 0xc0]] as const) {
    const g = await build(template(system, `${system}-c`));
    const rom = g.r?.ok ? readFileSync(join(BUILDS, g.r.jobId, g.r.rom!)) : null;
    let sum = 0;
    if (rom) for (let i = 0x134; i < 0x14d; i++) sum = (sum - rom[i] - 1) & 0xff;
    check(!!rom && rom[0x143] === cgb && rom[0x104] === 0xce && sum === rom[0x14d], `${system}: GBDK template builds, CGB byte 0x${cgb.toString(16)}, logo and checksum valid${g.error ? ` (${g.error.message})` : ''}`);
  }
  const flagged = await build({ ...template('gb', 'gb-c'), asFlags: ['-DDEBUG', '-Wf--opt-code-speed'], ldFlags: ['-Wl-m', '-Wm-ys'] });
  check(!!flagged.r?.ok, 'gbdk builds with compiler and linker flags');
  const broken = await build({ system: 'gb', files: [{ name: 'main.c', content: 'void main(void) {\n    nope = 1;\n}\n' }] });
  check(broken.r?.ok === false && broken.lines.some((l) => /main\.c:2:.*nope/.test(l)), 'C file without project.json uses GBDK and reports main.c:2');
} else console.log('SKIP  GBDK not installed (setup.bat -GBDK)');

for (const id of built) rmSync(join(BUILDS, id), { recursive: true, force: true });
process.exit(failed ? 1 : 0);
