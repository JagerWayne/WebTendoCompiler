// Self-check for the opcode helper data: assemble every form with the real toolchains and
// compare bytes, then run the line matcher over real source files.
// Usage: runtime\bun\bun.exe backend\check-opcodes.ts
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { set as s6502 } from '../frontend/src/data/opcodes/6502';
import { set as s65816 } from '../frontend/src/data/opcodes/65816';
import { set as arm } from '../frontend/src/data/opcodes/arm7tdmi';
import { lookup, parseLine } from '../frontend/src/data/opcodes/match';
import { set as sm83, UNDEFINED } from '../frontend/src/data/opcodes/sm83';
import type { CpuSet, Form } from '../frontend/src/data/opcodes/types';
import { BUILDS, PROJECTS, ROOT, run, TOOLS, type System } from './common';
import { compile } from './compile';
import { decompile } from './decompile';

let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failed++;
};
const work = join(BUILDS, 'opcode-check');
mkdirSync(work, { recursive: true });
const errors: string[] = [];
const tool = async (argv: string[]) => (await run(argv, work, (l, s) => s !== 'cmd' && errors.push(l))) === 0;
const forms = (set: CpuSet) => [...new Set(set.ops.values())].flatMap((o) => o.forms);
const byte = (h: string) => parseInt(h, 16);

// ---- SM83 against rgbasm ----
const gbForms = forms(sm83);
const codes = new Set(gbForms.map((f) => f.hex));
check(gbForms.length === 500 && codes.size === 500, `SM83 has 244 base + 256 CB opcodes (${codes.size})`);
check(UNDEFINED.every((c) => !codes.has(c.toString(16).toUpperCase())), 'SM83 omits the 11 undefined opcodes');
{
  const text = (f: Form) => f.syntax.replace(/\bsp\+e8/, 'sp + 5').replace(/\[a16\]|\[n16\]/, '[$1234]').replace('[a8]', '[$FF12]')
    .replace('n16', '$1234').replace('n8', '$12').replace(/\be8\b/, f.syntax.startsWith('jr') ? '@+2' : '5');
  writeFileSync(join(work, 'all.asm'), 'SECTION "a", ROM0[0]\n' + gbForms.map(text).join('\n') + '\n');
  const ok = (await tool([join(TOOLS.gb.dir, 'rgbasm.exe'), '-o', 'all.o', 'all.asm']))
    && (await tool([join(TOOLS.gb.dir, 'rgblink.exe'), '-o', 'all.gb', 'all.o']));
  check(ok, 'rgbasm accepts every SM83 form');
  if (ok) {
    const rom = readFileSync(join(work, 'all.gb'));
    let at = 0;
    const wrong: string[] = [];
    for (const f of gbForms) {
      const want = f.hex.split(' ').map(byte);
      if (!want.every((b, i) => rom[at + i] === b)) { wrong.push(`${f.syntax} expected ${f.hex} got ${rom[at]?.toString(16)}`); break; }
      at += Number(f.bytes);
    }
    check(!wrong.length, `SM83 opcode bytes and lengths match rgbasm ${wrong.join()}`);
  }
}

// ---- 6502 and 65816 against ca65 ----
for (const [name, set, cpu, prelude] of [
  ['6502', s6502, '6502X', ''], ['65816', s65816, '65816', '.p816\n.a8\n.i8\n'],
] as const) {
  const list = forms(set);
  if (name === '65816') check(new Set(list.map((f) => f.hex)).size === 256 && list.length === 256, '65816 covers all 256 opcodes');
  else check(list.filter((f) => !['lax', 'sax', 'dcp', 'isc', 'slo', 'rla', 'sre', 'rra', 'anc', 'alr', 'arr', 'axs'].includes(f.syntax.split(' ')[0])).length === 151, '6502 has the 151 official opcodes');
  writeFileSync(join(work, `${name}.s`), `${prelude}.code\n` + list.map((f) => f.sample).join('\n') + '\n');
  writeFileSync(join(work, `${name}.cfg`), 'MEMORY { ROM: start = $8000, size = $8000, file = %O; }\nSEGMENTS { CODE: load = ROM, type = ro; }\n');
  const exe = TOOLS.nes.dir;
  errors.length = 0;
  const ok = (await tool([join(exe, 'ca65.exe'), '--cpu', cpu, '-o', `${name}.o`, `${name}.s`]))
    && (await tool([join(exe, 'ld65.exe'), '-C', `${name}.cfg`, '-o', `${name}.bin`, `${name}.o`]));
  check(ok, `ca65 accepts every ${name} form ${ok ? '' : errors.slice(0, 8).join('\n')}`);
  if (!ok) continue;
  const bin = readFileSync(join(work, `${name}.bin`));
  let at = 0;
  let wrong = '';
  for (const f of list) {
    if (bin[at] !== byte(f.hex)) { wrong = `${f.sample}: expected ${f.hex} got ${bin[at]?.toString(16)}`; break; }
    at += parseInt(f.bytes, 10);
  }
  check(!wrong && at === bin.length, `${name} opcode bytes and lengths match ca65 ${wrong}`);
}

// ---- ARM and Thumb samples against GNU as ----
for (const state of ['arm', 'thumb'] as const) {
  const list = forms(arm).filter((f) => f.state === state);
  writeFileSync(join(work, `${state}.s`), `.syntax unified\n.cpu arm7tdmi\n.${state}\n` + list.map((f) => f.sample).join('\n') + '\n');
  errors.length = 0;
  const ok = await tool([join(TOOLS.gba.dir, 'arm-none-eabi-as.exe'), '-mcpu=arm7tdmi', '-mthumb-interwork', '-o', `${state}.o`, `${state}.s`]);
  check(ok, `GNU as accepts every ${state} sample (${list.length}) ${ok ? '' : errors.slice(0, 8).join('\n')}`);
}

// ---- matcher over real code ----
function unmatched(system: System, set: CpuSet, source: string): string[] {
  const lines = source.split(/\r?\n/);
  const out: string[] = [];
  lines.forEach((line, i) => {
    const p = parseLine(line, system);
    if (!p) return;
    const m = lookup(set, system, p, lines.slice(0, i + 1), lines);
    // Constant definitions (NAME equ / def) are not instructions.
    if (!m) { if (!/^\s*\w+\s+(equ|=)/i.test(line) && !/=/.test(line)) out.push(`${i + 1}: ${line.trim()}`); }
    else if (!m.directive && !m.matched.length) out.push(`${i + 1} (no form): ${line.trim()}`);
  });
  return out;
}

const SETS: Record<System, CpuSet> = { nes: s6502, snes: s65816, gb: sm83, gbc: sm83, gba: arm };
const SOURCE = /\.(s|asm)$/;
for (const system of Object.keys(SETS) as System[]) {
  const template = join(ROOT, 'templates', system);
  for (const f of readdirSync(template).filter((n) => SOURCE.test(n))) {
    const bad = unmatched(system, SETS[system], readFileSync(join(template, f), 'utf8'));
    check(!bad.length, `${system} template ${f}: every instruction is recognised ${bad.slice(0, 6).join(' | ')}`);
  }
  const built = await compile({ system, projectDir: template }, () => {});
  const d = await decompile(readFileSync(join(BUILDS, built.jobId, built.rom!)), built.rom!, () => {});
  const dir = join(PROJECTS, d.project);
  const bad = readdirSync(dir).filter((n) => /\.(s|asm)$/.test(n) && n !== 'arm.asm')
    .flatMap((n) => unmatched(system, SETS[system], readFileSync(join(dir, n), 'utf8')));
  check(!bad.length, `${system} disassembly: every instruction is recognised ${bad.slice(0, 6).join(' | ')}`);
  rmSync(dir, { recursive: true, force: true });
}

// ---- exact forms asked for ----
const form = (system: System, line: string, before: string[] = []) => {
  const m = lookup(SETS[system], system, parseLine(line, system)!, [...before, line]);
  return m ? (m.directive ? m.op.fullName : m.matched.map((i) => m.op.forms[i].hex).join(',')) : 'none';
};
for (const [system, line, want] of [
  ['gb', '    ldh a, [$FF44]', 'F0'], ['gb', '    ldh [$FF40], a', 'E0'], ['gb', '    ld [hl+], a', '22'], ['gb', '    ld a, [de]', '1A'],
  ['gb', '    ld sp, $E000', '31'], ['gb', '    jr c, .waitOff', '38'], ['gb', '    jr Loop', '18'], ['gb', '    xor a', 'AF'], ['gb', '    cp 144', 'FE'],
  ['gb', '    dec bc', '0B'], ['gb', '    dec [hl]', '35'], ['gb', '    or c', 'B1'], ['gb', '    bit 2, b', 'CB 50'], ['gb', 'SECTION "main", ROM0[$150]', 'Section'],
  ['gbc', '.copy: ld [hl+], a ; comment', '22'], ['nes', ':   bit $2002', '2C'], ['nes', '    sta $0200,x', '9D'], ['nes', '    lda #$3F', 'A9'],
  ['nes', '    bpl :-', '10'], ['snes', '    sta f:$7E0000,x', '9F'], ['snes', '    rep #$30', 'C2'],
] as [System, string, string][]) check(form(system, line) === want, `${system} "${line.trim()}" -> ${form(system, line)} (want ${want})`);

for (const line of ['; ld a, b', 'Start:', '.waitOff:', '.clearVram:', '  // xor a', '    "ld a"']) check(parseLine(line, 'gb') === null, `ignored: ${line.trim()}`);
const thumb = lookup(arm, 'gba', parseLine('  ldrlo r3, [r0], #4', 'gba')!, ['.arm', '  ldrlo r3, [r0], #4']);
check(thumb?.op.mnemonic === 'ldr' && thumb.op.forms[thumb.matched[0]].state === 'arm', 'ldrlo resolves to ldr in ARM state');

rmSync(work, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
