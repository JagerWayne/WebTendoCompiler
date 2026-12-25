// Self-check for the SNES disassembler on large synthetic ROMs: known code hidden in random data.
// Usage: runtime\bun\bun.exe backend\check-snes.ts
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TABLE } from '../shared/w65816-table';
import { BUILDS } from './common';
import { compile } from './compile';
import { disasmSnes } from './disasm-snes';
import { MODES, toOffset, type Mapping } from './w65816';

let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failed++;
};

function fixture(mapping: Mapping, size: number, copier: number) {
  const rom = new Uint8Array(size);
  let seed = 12345;
  for (let i = 0; i < size; i++) rom[i] = (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 24;
  const header = mapping === 'LoROM' ? 0x7fc0 : mapping === 'HiROM' ? 0xffc0 : 0x40ffc0;
  let instructions = 0;
  const put = (addr: number, code: number[][]) => {
    let off = toOffset(addr, mapping, size)!;
    for (const i of code) (rom.set(i, off), (off += i.length), instructions++);
  };
  const far = mapping === 'LoROM' ? 0x858000 : 0xc59000; // a routine in another bank
  const reset = [
    [0x18], [0xfb], // clc, xce
    [0xc2, 0x30], // rep #$30
    [0xa9, 0x34, 0x12], // lda #$1234 (16-bit)
    [0x08], // php
    [0xe2, 0x20], // sep #$20
    [0xa9, 0x7f], // lda #$7F (8-bit)
    [0x28], // plp
    [0xa9, 0xcd, 0xab], // lda #$ABCD (16-bit again)
    [0x20, 0x00, 0x90], // jsr $9000
    [0x22, far & 0xff, (far >> 8) & 0xff, far >> 16], // jsl far
    [0x82, 0x02, 0x00], // brl +2 (over two bytes of data)
  ];
  put(0x8000, reset);
  const after = 0x8000 + reset.reduce((a, i) => a + i.length, 0) + 2;
  put(after, [[0xd0, 0xfe], [0x4c, 0x00, 0xa0]]); // bne *, jmp $A000
  put(0x9000, [[0x8d, 0x00, 0x21], [0x60]]); // sta $2100, rts
  put(0xa000, [[0x80, 0xfe]]); // bra *
  put(far, [[0xa9, 0x01, 0x00], [0x54, 0x7e, 0x7f], [0x6b]]); // lda #$0001, mvn, rtl
  put(0xb000, [[0x40]]); // rti, shared by the other vectors

  rom.fill(0, header, header + 0x40);
  rom.set(new TextEncoder().encode('WEBTENDO SELFCHECK   '), header);
  rom[header + 0x15] = mapping === 'LoROM' ? 0x20 : mapping === 'HiROM' ? 0x21 : 0x25;
  rom.set([0xcb, 0xed, 0x34, 0x12], header + 0x1c);
  for (let v = 0x24; v < 0x40; v += 2) rom.set([0x00, 0xb0], header + v);
  rom.set([0x00, 0x80], header + 0x3c);

  const file = new Uint8Array(copier + size);
  file.set(rom, copier);
  return { file, instructions };
}

for (const [mapping, size, copier] of [['LoROM', 6 << 20, 0], ['HiROM', 1 << 20, 512], ['ExHiROM', 8 << 20, 0]] as const) {
  const { file, instructions } = fixture(mapping, size, copier);
  const dir = mkdtempSync(join(tmpdir(), 'wt-snes-'));
  let job = '';
  try {
    writeFileSync(join(dir, 'original.sfc'), file);
    writeFileSync(join(dir, 'project.json'), JSON.stringify({ system: 'snes', nofix: true }));
    const before = process.memoryUsage().rss;
    const started = performance.now();
    disasmSnes(file, dir, { system: 'snes', fields: { mapping, copierHeader: copier > 0 } });
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    const rss = Math.round((process.memoryUsage().rss - before) / 1048576);
    const sources = readdirSync(dir).filter((n) => /^bank_.*\.asm$/.test(n));
    const text = sources.map((n) => readFileSync(join(dir, n), 'utf8')).join('\n');
    const emitted = text.match(/^ {4}(?!\.)[a-z]{3}\b.*; \$[0-9A-F]{6}$|^ {4}\.byte .*; \$[0-9A-F]{6} [a-z]{3}$/gm) ?? [];
    const kb = Math.round(readdirSync(dir).filter((n) => n.endsWith('.asm')).reduce((a, n) => a + statSync(join(dir, n)).size, 0) / 1024);
    console.log(`      ${mapping} ${size >> 20} MB: ${seconds}s, +${rss} MB RSS, ${sources.length} bank files, ${kb} KB of source`);
    check(emitted.length === instructions, `${mapping}: exactly the reachable instructions are decoded (${emitted.length}/${instructions})`);
    check(!/^ {4}\.byte .*[a-z]{3}$/m.test(text.replace(/^.*(mvn|mvp)$/gm, '')), `${mapping}: nothing was demoted`);
    check(/jsr \.loword\(L_/.test(text) && /jsl f:L_/.test(text) && /brl L_/.test(text) && /\.a16/.test(text) && text.includes('lda #$7F'), `${mapping}: labels and M/X widths`);

    const built = await compile({ system: 'snes', projectDir: dir }, (l, s) => s === 'err' && console.log(l));
    job = built.jobId;
    check(built.ok && readFileSync(join(BUILDS, job, built.rom!)).equals(Buffer.from(file)), `${mapping}: rebuilds byte-identical`);
  } catch (e) {
    check(false, `${mapping}: ${(e as Error).stack}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    if (job) rmSync(join(BUILDS, job), { recursive: true, force: true });
  }
}

// Every opcode once, with zero and high operands, plus a jump into an instruction and an M/X conflict.
for (const fill of [0x00, 0xf3]) {
  const rom = new Uint8Array(0x10000);
  const stops = new Set(['brk', 'cop', 'wdm', 'bra', 'brl', 'jmp', 'jml', 'rts', 'rtl', 'rti', 'stp']);
  let at = 0x0000;
  let routine = 0x4000;
  const main: number[] = [0x18, 0xfb];
  for (let op = 0; op < 256; op++) {
    const [name, mode] = TABLE[op];
    if (['brk', 'cop', 'wdm', 'rep', 'sep', 'plp', 'xce'].includes(name)) continue;
    const size = mode === 'rel' || mode === 'imm_m' || mode === 'imm_x' ? 1 : mode === 'raw' ? 2 : MODES[mode][0];
    const operand = Array(size).fill(mode === 'rel' || name === 'brl' || name === 'jsr' || name === 'jsl' || name === 'jmp' || name === 'jml' ? 0 : fill);
    if (mode === 'rel') operand[0] = 0;
    if (name === 'jsr' && mode === 'abs') operand.splice(0, 2, 0x00, 0xb0);
    if (name === 'jsl') operand.splice(0, 3, 0x00, 0xb0, 0x80); // a mirror of bank 0
    if (stops.has(name) && name !== 'bra' && name !== 'brl') {
      main.push(0x20, routine & 0xff, (routine >> 8) | 0x80);
      rom.set([op, ...operand], routine);
      routine += 8;
    } else if (name !== 'bra' && name !== 'brl') main.push(op, ...operand);
  }
  main.push(0x20, 0x00, 0xa0, 0xc2, 0x30, 0x20, 0x00, 0xa0, 0xd0, 0xfc, 0x82, 0x00, 0x00, 0x80, 0xfe);
  rom.set(main, at);
  rom.set([0x60], 0x2000); // $A000, called with both widths
  rom.set([0x6b], 0x3000); // $B000
  rom.set([0x00, 0x80], 0x7ffc);
  const dir = mkdtempSync(join(tmpdir(), 'wt-snes-'));
  let job = '';
  try {
    writeFileSync(join(dir, 'original.sfc'), rom);
    writeFileSync(join(dir, 'project.json'), JSON.stringify({ system: 'snes', nofix: true }));
    disasmSnes(rom, dir, { system: 'snes', fields: { mapping: 'LoROM', copierHeader: false } });
    const text = readFileSync(join(dir, 'bank_00.asm'), 'utf8');
    const demoted = text.split('\n').filter((l) => /^ {4}\.byte .*; \$[0-9A-F]{6} (?!mvn|mvp|per)[a-z]{3}$/.test(l));
    check(!demoted.length, `all opcodes (operand ${fill}): none demoted ${demoted.join(' | ')}`);
    check(text.includes('also reached with other M/X'), `all opcodes (operand ${fill}): M/X conflict noted`);
    const built = await compile({ system: 'snes', projectDir: dir }, (l, s) => s === 'err' && console.log(l));
    job = built.jobId;
    check(built.ok && readFileSync(join(BUILDS, job, built.rom!)).equals(Buffer.from(rom)), `all opcodes (operand ${fill}): rebuilds byte-identical`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    if (job) rmSync(join(BUILDS, job), { recursive: true, force: true });
  }
}

process.exit(failed ? 1 : 0);
