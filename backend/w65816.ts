// 65816 decoding, address mapping and recursive-descent tracing for the SNES disassembler.
import { TABLE } from '../shared/w65816-table';

export const hex = (v: number, n: number) => '$' + v.toString(16).toUpperCase().padStart(n * 2, '0');

export const MODES: Record<string, [bytes: number, fmt: (h: string) => string]> = {
  imp: [0, () => ''], acc: [0, () => 'a'], imm8: [1, (h) => `#${h}`],
  dp: [1, (h) => `z:${h}`], dpx: [1, (h) => `z:${h},x`], dpy: [1, (h) => `z:${h},y`],
  ind: [1, (h) => `(${h})`], idx: [1, (h) => `(${h},x)`], idy: [1, (h) => `(${h}),y`],
  idl: [1, (h) => `[${h}]`], idly: [1, (h) => `[${h}],y`], sr: [1, (h) => `${h},s`], sry: [1, (h) => `(${h},s),y`],
  abs: [2, (h) => `a:${h}`], absx: [2, (h) => `a:${h},x`], absy: [2, (h) => `a:${h},y`],
  absi: [2, (h) => `(${h})`], absix: [2, (h) => `(${h},x)`], absl: [2, (h) => `[${h}]`], word: [2, (h) => h],
  long: [3, (h) => `f:${h}`], longx: [3, (h) => `f:${h},x`],
};

export type Mapping = 'LoROM' | 'HiROM' | 'ExHiROM';

/** CPU address to ROM file offset (header already stripped), or null for anything that is not ROM. */
export function toOffset(addr: number, mapping: Mapping, length: number): number | null {
  const bank = addr >>> 16;
  const lo = addr & 0xffff;
  if (bank === 0x7e || bank === 0x7f) return null; // work RAM
  const system = (bank & 0x7f) < 0x40; // banks where the low half is hardware and RAM
  if (system && lo < 0x8000) return null;
  let off: number;
  if (mapping === 'LoROM') {
    if (lo < 0x8000) return null;
    off = (length > 0x400000 ? bank : bank & 0x7f) * 0x8000 + (lo & 0x7fff);
  } else {
    off = (bank & 0x3f) * 0x10000 + lo;
    if (mapping === 'ExHiROM' && bank < 0x80) off += 0x400000;
  }
  return off < length ? off : null;
}

/** The CPU address a ROM offset is linked at. */
export function toAddress(off: number, mapping: Mapping): number {
  if (mapping === 'LoROM') return (off >>> 15) * 0x10000 + 0x8000 + (off & 0x7fff);
  if (mapping === 'HiROM') return 0xc00000 + off;
  return off < 0x400000 ? 0xc00000 + off : off;
}

export const START = 1, BODY = 2, M16 = 4, X16 = 8, ALSO = 16, DEMOTED = 32, TARGET = 64;

export function instruction(rom: Uint8Array, off: number, flags: number) {
  const [name, mode] = TABLE[rom[off]];
  let size: number;
  if (mode === 'rel') size = 1;
  else if (mode === 'imm_m') size = flags & M16 ? 2 : 1;
  else if (mode === 'imm_x') size = flags & X16 ? 2 : 1;
  else if (mode === 'raw') size = name === 'mvn' || name === 'mvp' || name === 'per' || name === 'brl' ? 2 : 1;
  else size = MODES[mode][0];
  return { name, mode, size };
}

/** The CPU address a branch, jump or call at `pc` goes to, or null. */
export function flowTarget(rom: Uint8Array, off: number, pc: number, name: string, mode: string): number | null {
  const bank = pc & 0xff0000;
  const word = rom[off + 1] | (rom[off + 2] << 8);
  if (mode === 'rel') return bank | ((pc + 2 + ((rom[off + 1] << 24) >> 24)) & 0xffff);
  if (name === 'brl') return bank | ((pc + 3 + word) & 0xffff);
  if (mode === 'abs' && (name === 'jsr' || name === 'jmp')) return bank | word;
  if ((name === 'jsl' || name === 'jml') && mode === 'long') return word | (rom[off + 3] << 16);
  return null;
}

type State = { pc: number; m16: boolean; x16: boolean; emulation: boolean; stack: [boolean, boolean][] };

/**
 * Follows every path from the header vectors. `flags` marks each instruction byte and its M/X widths;
 * `banks` keeps the program bank each instruction was reached in. The first decoding of a byte wins.
 */
export function trace(rom: Uint8Array, mapping: Mapping) {
  const header = mapping === 'LoROM' ? 0x7fc0 : mapping === 'HiROM' ? 0xffc0 : 0x40ffc0;
  const bankSize = mapping === 'LoROM' ? 0x8000 : 0x10000;
  const flags = new Uint8Array(rom.length);
  const banks = new Uint8Array(rom.length);
  const queue: State[] = [];
  // Popped from the end, so RESET (pushed last) wins any disagreement. Native COP BRK NMI IRQ, emulation COP NMI IRQ, RESET.
  for (const vector of [0x24, 0x26, 0x2a, 0x2e, 0x34, 0x3a, 0x3e, 0x3c]) {
    const pc = rom[header + vector] | (rom[header + vector + 1] << 8);
    if (pc !== 0xffff) queue.push({ pc, m16: false, x16: false, emulation: vector >= 0x34, stack: [] });
  }

  while (queue.length) {
    let { pc, m16, x16, emulation, stack } = queue.pop()!;
    let carry: boolean | null = null;
    for (;;) {
      const off = toOffset(pc, mapping, rom.length);
      if (off === null) break;
      const width = (m16 ? M16 : 0) | (x16 ? X16 : 0);
      if (flags[off] & START) {
        if ((flags[off] & (M16 | X16)) !== width) flags[off] |= ALSO;
        break;
      }
      if (flags[off] & BODY) break; // a jump into the middle of an instruction stays a number
      const { name, mode, size } = instruction(rom, off, width);
      if (name === 'brk' || name === 'cop' || name === 'wdm') break; // almost always means this is not code
      const end = off + 1 + size;
      if (end > rom.length || Math.floor((end - 1) / bankSize) !== Math.floor(off / bankSize)) break;
      if (end > header && off < header + 0x40) break;
      let clash = false;
      for (let k = off + 1; k < end; k++) if (flags[k]) clash = true;
      if (clash) break;
      flags[off] = START | width;
      flags.fill(BODY, off + 1, end);
      banks[off] = pc >>> 16;

      if (name === 'rep' || name === 'sep') {
        const wide = name === 'rep';
        if (!(wide && emulation)) {
          if (rom[off + 1] & 0x20) m16 = wide;
          if (rom[off + 1] & 0x10) x16 = wide;
        }
      } else if (name === 'php') stack = [...stack, [m16, x16]];
      else if (name === 'plp' && stack.length) {
        [m16, x16] = stack[stack.length - 1];
        stack = stack.slice(0, -1);
      } else if (name === 'xce' && carry !== null) {
        emulation = carry;
        if (carry) m16 = x16 = false;
      }
      carry = name === 'clc' ? false : name === 'sec' ? true : null;

      const target = flowTarget(rom, off, pc, name, mode);
      if (target !== null) queue.push({ pc: target, m16, x16, emulation, stack });
      if (name === 'bra' || name === 'brl' || name === 'jmp' || name === 'jml' || name === 'rts' || name === 'rtl' || name === 'rti' || name === 'stp') break;
      pc = (pc & 0xff0000) | ((pc + 1 + size) & 0xffff);
    }
  }
  return { flags, banks, header, bankSize };
}
