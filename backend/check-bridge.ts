// Self-check for the live memory bridge and freeze loop, against a fake Game Boy core.
// Usage: runtime\bun\bun.exe backend\check-bridge.ts
import { engine } from '../frontend/src/cheats/engine';
import { setLiveSource } from '../frontend/src/memory';
import type { CheatEntry } from '../shared/cheatTypes';

const heap = new Uint8Array(1 << 17);
const WRAM = 1000, SRAM = 10000, HRAM = 43000, STATE = 50000;
// Each state entry is "label\0", a 24-bit size, then the data.
const entries = [{ label: 'wram', at: WRAM, size: 0x2000 }, { label: 'sram', at: SRAM, size: 0x8000 }, { label: 'hram', at: HRAM, size: 0x200 }];
const LENGTH = 16 + entries.reduce((n, e) => n + e.label.length + 4 + e.size, 0);
const AT = 16 + 8;
heap.set(Array.from({ length: 64 }, (_, i) => 90 + i), SRAM + 0x100);
heap.set(Array.from({ length: 64 }, (_, i) => 160 + i), HRAM);
heap.set(Array.from({ length: 64 }, (_, i) => 1 + i), WRAM);
const codes: string[] = [];
const serialise = () => {
  heap.set([...'RASTATE'].map((c) => c.charCodeAt(0)), STATE);
  let o = STATE + 16;
  for (const e of entries) {
    heap.set([...`${e.label}\0`].map((c) => c.charCodeAt(0)), o);
    o += e.label.length + 1;
    heap.set([e.size >> 16, (e.size >> 8) & 255, e.size & 255], o);
    heap.copyWithin(o + 3, e.at, e.at + e.size);
    o += 3 + e.size;
  }
};
const gm = {
  getState: () => (serialise(), heap.slice(STATE, STATE + LENGTH)),
  loadState: (s: Uint8Array) => { let o = 16; for (const e of entries) { o += e.label.length + 4; heap.set(s.subarray(o, o + e.size), e.at); o += e.size; } },
  toggleMainLoop: () => {},
  setCheat: (_i: number, _on: 0 | 1, code: string) => void codes.push(code),
  resetCheat: () => void (codes.length = 0),
  functions: { saveStateInfo: () => (serialise(), `${LENGTH}|${STATE}|1`) },
  Module: { HEAPU8: heap },
};
globalThis.requestAnimationFrame = ((f: () => void) => setTimeout(f, 16)) as unknown as typeof requestAnimationFrame;
const frame = () => ({ contentWindow: { EJS_emulator: { started: true, gameManager: { ...gm } } } }) as unknown as HTMLIFrameElement;

let failed = 0;
const check = (ok: boolean, what: string) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) failed++; };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cheat = (id: string, address: number, value: number, extra: Partial<CheatEntry> = {}): CheatEntry =>
  ({ id, label: id, enabled: true, kind: 'raw', address, width: 8, value, mode: 'freeze', ...extra });

setLiveSource(frame(), 'gb');
check(engine.snapshot()![0].writable === false, 'read-only before the memory is located');
check(!engine.poke('wram', 0, 9, 8), 'poke refused before the memory is located');
await wait(1500);
check(engine.snapshot()![0].writable, 'live pointer proven');
check(engine.poke('wram', 0x100, 0x1234, 16) && heap[WRAM + 0x100] === 0x34 && heap[WRAM + 0x101] === 0x12, 'little-endian poke');
check(!engine.poke('wram', 0x1fff, 1, 16), 'poke past the end refused');

const list = [cheat('f', 0xc200, 7), cheat('o', 0xc201, 8, { mode: 'once' }), cheat('c', 0xc202, 9, { mode: 'conditional' }), cheat('x', 0x1234, 1), cheat('g', 0, 0, { kind: 'code', code: '010700C0' })];
engine.setCheats(list);
await wait(100);
heap.fill(0, WRAM + 0x200, WRAM + 0x203);
await wait(100);
check(heap[WRAM + 0x200] === 7 && heap[WRAM + 0x201] === 0 && heap[WRAM + 0x202] === 9, 'freeze, once and conditional');
check(codes.join() === '010700C0', 'code handed to the core once');
check(!!engine.problems().x && !engine.problems().f, 'bad address reported');
engine.setCheats(list.map((c) => ({ ...c, enabled: false })));
await wait(100);
check(codes.length === 0, 'disabling resets the core codes');

engine.setCheats([cheat('h', 0xff80, 0x42)]);
await wait(100);
check(heap[HRAM + 0x180] === 0x42 && heap[SRAM + 0x5f80] === 0, 'an HRAM address is not taken for banked save RAM');

engine.setCheats(list);
heap.fill(0, WRAM + 0x200, WRAM + 0x203);
setLiveSource(frame(), 'gb');
await wait(1500);
check(heap[WRAM + 0x200] === 7 && heap[WRAM + 0x201] === 8 && codes.length === 1, 'cheats re-applied after a restart');
process.exit(failed ? 1 : 0);
