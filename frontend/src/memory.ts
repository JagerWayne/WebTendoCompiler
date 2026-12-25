// Live RAM of the running game. The EmulatorJS cores export no memory pointers, only savestates,
// so each region is cut out of the state of its core (fceumm, snes9x, gambatte, mGBA).
import type { System } from './api';

export type LiveId = 'wram' | 'iwram' | 'vram' | 'oam';
export type LiveRegion = { id: LiveId; base: number; data: Uint8Array };

const bytes = (s: string) => [...s].map((c) => c.charCodeAt(0));
const text = (b: Uint8Array) => String.fromCharCode(...b);

function indexOf(data: Uint8Array, needle: ArrayLike<number>, from = 0): number {
  if (!needle.length) return -1;
  for (let i = data.indexOf(needle[0], from); i >= 0 && i <= data.length - needle.length; i = data.indexOf(needle[0], i + 1)) {
    let k = 1;
    while (k < needle.length && data[i + k] === needle[k]) k++;
    if (k === needle.length) return i;
  }
  return -1;
}

export type RegionId = LiveId | 'sram' | 'hram';
/** A contiguous piece of a savestate that mirrors core memory, and the console regions inside it. */
export type Block = { name: string; at: number; size: number; regions: { id: RegionId; base: number; off: number; size: number }[] };

/** Memory blocks of a savestate. A layout that is not recognised yields nothing for that block. */
export function stateBlocks(state: Uint8Array, system: System): Block[] {
  // RetroArch wraps the core's state: "RASTATE" + version, then a "MEM " chunk header.
  const skip = text(state.subarray(0, 7)) === 'RASTATE' ? 16 : 0;
  const s = state.subarray(skip);
  const out: Block[] = [];
  const add = (name: string, at: number, size: number, regions: Block['regions']) => {
    if (at >= 0 && size > 0 && at + size <= s.length && regions.every((r) => r.off + r.size <= size))
      out.push({ name, at: at + skip, size, regions });
  };
  const one = (id: RegionId, base: number, at: number, size: number, take = size) => add(id, at, size, [{ id, base, off: 0, size: take }]);

  if (system === 'nes') {
    // FCEU chunks: 4-character name, 32-bit little-endian size, data.
    const chunk = (id: RegionId, base: number, name: string, size: number) => {
      const i = indexOf(s, [...bytes(name), size & 255, (size >> 8) & 255, 0, 0]);
      one(id, base, i < 0 ? -1 : i + 8, size);
    };
    chunk('wram', 0, 'RAM\0', 0x800);
    chunk('sram', 0x6000, 'WRAM', 0x2000); // only carts with work or battery RAM
    chunk('vram', 0x2000, 'NTAR', 0x800); // nametables; pattern tables are in the ROM
    chunk('oam', 0, 'SPRA', 0x100);
  } else if (system === 'snes') {
    // snes9x blocks: "NAM:000000:" followed by that many bytes.
    if (text(s.subarray(0, 14)) !== '#!s9xsnp:0012\n') return out;
    for (let o = 14; o + 11 <= s.length; ) {
      const head = /^(\w{3}):(\d{6}):$/.exec(text(s.subarray(o, o + 11)));
      if (!head) break;
      const [name, size] = [head[1], Number(head[2])];
      if (name === 'RAM') one('wram', 0x7e0000, o + 11, size);
      // shortcut: the block is 512 KB whatever the cart holds; 32 KB covers ordinary carts.
      if (name === 'SRA') one('sram', 0x700000, o + 11, size, Math.min(size, 0x8000));
      if (name === 'VRA') one('vram', 0, o + 11, size);
      // OAMData inside the PPU block; the offset holds for this snapshot version and size only.
      if (name === 'PPU' && size === 2652) one('oam', 0, o + 11 + 2003, 544);
      o += 11 + size;
    }
  } else if (system === 'gb' || system === 'gbc') {
    // Gambatte entries: "label\0", 24-bit big-endian size, data.
    const entry = (label: string, regions: (size: number) => Block['regions']) => {
      const i = indexOf(s, bytes(`${label}\0`));
      if (i < 0) return;
      const o = i + label.length + 1;
      const size = (s[o] << 16) | (s[o + 1] << 8) | s[o + 2];
      add(label, o + 3, size, regions(size));
    };
    const whole = (id: RegionId, base: number) => (size: number) => [{ id, base, off: 0, size }];
    entry('wram', whole('wram', 0xc000));
    entry('sram', whole('sram', 0xa000));
    entry('vram', whole('vram', 0x8000));
    // One 512-byte block: OAM at FE00, I/O registers, then HRAM at FF80.
    entry('hram', () => [{ id: 'hram', base: 0xff80, off: 0x180, size: 0x7f }, { id: 'oam', base: 0xfe00, off: 0, size: 0xa0 }]);
  } else if (s.length >= 0x61000 && s[3] === 0x01) {
    // mGBA's GBASerializedState has fixed offsets; the libretro core appends the save memory.
    one('wram', 0x02000000, 0x21000, 0x40000);
    one('iwram', 0x03000000, 0x19000, 0x8000);
    one('sram', 0x0e000000, 0x61000, 0x8000);
    one('vram', 0x06000000, 0x1000, 0x18000);
    one('oam', 0x07000000, 0xc00, 0x400);
  }
  return out;
}

/** The regions the memory viewer shows. */
export function parseState(state: Uint8Array, system: System): LiveRegion[] {
  const shown: RegionId[] = ['wram', 'iwram', 'vram', 'oam'];
  return shown.flatMap((id) => stateBlocks(state, system).flatMap((b) => b.regions
    .filter((r) => r.id === id)
    .map((r) => ({ id: id as LiveId, base: r.base, data: state.slice(b.at + r.off, b.at + r.off + r.size) }))));
}

/** "$2000", "0x02000000" or "2000" (hex) to an offset in the region, taking either a bus address or an offset. */
export function toOffset(input: string, base: number, length: number): number | null {
  const m = /^\s*(?:\$|0x)?([0-9a-f]+)\s*$/i.exec(input);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  if (n >= base && n < base + length) return n - base;
  return n < length ? n : null;
}

/** "#120" is a decimal value (little-endian); anything else is hex bytes as written: "DE AD", "0xDEAD". */
export function toPattern(input: string): number[] | null {
  const value = /^\s*#(\d+)\s*$/.exec(input);
  if (value) {
    let n = Number(value[1]);
    if (n > 0xffffffff) return null;
    const out = [n & 255];
    while ((n = Math.floor(n / 256))) out.push(n & 255);
    return out;
  }
  const hex = input.replace(/\$|0x|[\s,]/gi, '');
  if (!/^(?:[0-9a-f]{2})+$|^[0-9a-f]$/i.test(hex)) return null;
  return hex.match(/.{1,2}/g)!.map((b) => parseInt(b, 16));
}

/** Next match after `after`, wrapping around; -1 if the pattern is not there. */
export function findBytes(data: Uint8Array, pattern: number[], after = -1): number {
  const next = indexOf(data, pattern, after + 1);
  return next >= 0 ? next : indexOf(data, pattern);
}

export type GameManager = {
  getState(): Uint8Array;
  loadState(state: Uint8Array): void;
  toggleMainLoop(running: 0 | 1): void;
  setCheat(index: number, enabled: 0 | 1, code: string): void;
  resetCheat(): void;
  functions: { saveStateInfo(): string };
  Module: { HEAPU8: Uint8Array };
};
type EmulatorWindow = Window & { EJS_emulator?: { started?: boolean; paused?: boolean; gameManager?: GameManager } };

let source: { frame: HTMLIFrameElement; system: System } | null = null;

/** The Emulator component registers its iframe here. */
export function setLiveSource(frame: HTMLIFrameElement | null, system: System) {
  source = frame ? { frame, system } : null;
}

export const runningEmulator = () => {
  const emulator = (source?.frame.contentWindow as EmulatorWindow | null)?.EJS_emulator;
  if (!source || !emulator?.started || !emulator.gameManager) return null;
  return { system: source.system, paused: !!emulator.paused, gm: emulator.gameManager, read: () => emulator.gameManager!.getState() };
};
