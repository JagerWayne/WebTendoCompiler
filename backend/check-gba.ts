// Self-check: a >1 MB ROM mixing real compiled code and random data disassembles to real
// instructions and rebuilds byte for byte. Usage: runtime\bun\bun.exe backend\check-gba.ts
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BUILDS, ROOT } from './common';
import { compile } from './compile';
import { disasmGba } from './disasm-gba';

const FAR = 0x120000;
const template = (n: string) => ({ name: n, content: readFileSync(join(ROOT, 'templates', 'gba', n), 'utf8') });
const extra = `
#define OUT (*(volatile unsigned *)0x02000000)
__attribute__((section(".far"), noinline)) int far_sum(int n) { volatile int t = 0; for (int i = 0; i < n; i++) t += i * 7; return t; }
__attribute__((section(".far"), noinline)) int far_pick(int n) { return far_sum(n) / (n | 1); }
int (*const table[])(int) = { far_sum, far_pick };
void use_table(int i) { OUT = table[i & 1](i); }
`;
const main = template('main.c').content.replace('int main(void) {', 'void use_table(int);\nint main(void) {\n    use_table(3);');
const ld = template('gba.ld').content.replace('.data : {', `.far 0x${(0x08000000 + FAR).toString(16)} : { *(.far*) } > ROM\n    .data : {`);

let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failed++;
};
const log: string[] = [];
const built = await compile(
  { system: 'gba', files: [{ name: 'main.c', content: main }, { name: 'extra.c', content: extra }, template('crt0.s'), { name: 'gba.ld', content: ld }] },
  (l) => void log.push(l),
);
if (!built.ok) throw new Error(log.join('\n'));
const code = readFileSync(join(BUILDS, built.jobId, built.rom!));

// Random data everywhere except the two code areas; the length is deliberately not a multiple of 4.
const rom = new Uint8Array((2 << 20) + 6);
let seed = 1;
for (let i = 0; i < rom.length; i++) rom[i] = (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16;
const low = code.indexOf(Buffer.alloc(4096)); // end of the low code, before the gap objcopy zero-fills
rom.set(code.subarray(0, low < 0 ? 0x1000 : low), 0);
rom.set(code.subarray(FAR), FAR);

const dir = mkdtempSync(join(tmpdir(), 'wt-gba-'));
try {
  const started = Date.now();
  await disasmGba(rom, dir, (l, s) => void (s === 'err' && console.log(l)));
  console.log(`disassembled in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  const files = readdirSync(dir);
  const source = files.filter((f) => f.endsWith('.s')).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  const count = (re: RegExp) => source.match(re)?.length ?? 0;
  check(count(/^ {4}(push|pop|mov|movs|adds|ldr|str|bl|bx|cmp)\b/gm) > 40, `real instructions (${count(/^ {4}[a-z]/gm)} lines)`);
  check(count(/^ {4}bl sub_08/gm) > 0, 'BL uses a label');
  check(count(/^ {4}b(eq|ne|lt|gt|le|ge|cc|cs|hi|ls)?(\.n)? (loc|sub)_/gm) > 0, 'branches use labels');
  check(count(/^ {4}ldr(\.w)? \w+, pool_/gm) > 0, 'literal loads use pool labels');
  check(count(/^ {4}\.word sub_/gm) > 0, 'function pointers are symbolic');
  check(!/ldr \w+, =/.test(source), 'no ldr =value pseudo instructions');
  check(files.some((f) => f.startsWith('data_')) && files.includes('text_00120000.s'), `chunked: ${files.filter((f) => f.endsWith('.s')).join(' ')}`);
  const functions = JSON.parse(readFileSync(join(dir, 'functions.json'), 'utf8')) as { address: number; arch: string }[];
  check(functions.some((f) => f.address >= 0x08000000 + FAR && f.arch === 'thumb'), `functions.json: ${functions.length} entries, including past 1 MB`);

  writeFileSync(join(dir, 'project.json'), JSON.stringify({ system: 'gba', nofix: true }));
  const again = await compile({ system: 'gba', projectDir: dir }, (l) => void log.push(l));
  check(again.ok && Buffer.from(rom).equals(readFileSync(join(BUILDS, again.jobId, again.rom!))), 'compile() rebuilds byte-identical');
  if (failed) console.log(log.slice(-20).join('\n'), '\n', source.slice(0, 4000));
} finally {
  mkdirSync(BUILDS, { recursive: true });
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
