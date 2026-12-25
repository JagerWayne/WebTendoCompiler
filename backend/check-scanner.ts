// Self-check for the cheat search scanner, including the real worker. Usage: bun backend/check-scanner.ts
import { ScanSession, type ScanRegion } from '../frontend/src/cheats/scanCore';
import { scanner } from '../frontend/src/cheats/scanner';
import type { ScanType } from '../frontend/src/cheats/types';

let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failed++;
};
const throws = (fn: () => unknown) => { try { fn(); return false; } catch { return true; } };

const u8: ScanType = { width: 8, signed: false, bigEndian: false };
const wram = (bytes: number[], base = 0xc000): ScanRegion => ({ id: 'wram', base, data: Uint8Array.from(bytes) });
const hram = (bytes: number[]): ScanRegion => ({ id: 'hram', base: 0xff80, data: Uint8Array.from(bytes) });
const at = (s: ScanSession) => s.page(0, 100).map((h) => `${h.region}+${h.offset}`).join(' ');

let s = new ScanSession();
check(s.start([wram([5, 1, 5]), hram([5])], u8, 5).matches === 3 && at(s) === 'wram+0 wram+2 hram+0', 'exact across two regions');
check(s.next([wram([4, 1, 5]), hram([5])], 'exact', 4).matches === 1 && at(s) === 'wram+0', 'exact narrows');
const hit = s.page(0, 1)[0];
check(hit.address === 0xc000 && hit.previous === 5 && hit.current === 4, 'hit has address, previous and current');
check(s.undo().matches === 3 && !s.undo().canUndo && s.page(0, 100).length === 3, 'undo restores and stops at the first pass');

s = new ScanSession();
s.start([wram([1, 2, 3, 4])], { ...u8, width: 16 });
check(at(s) === 'wram+0 wram+1 wram+2', '16-bit includes unaligned offsets and stops before the region end');
check(s.start([wram([0x34, 0x12, 0x00])], { ...u8, width: 16 }, 0x1234).matches === 1, '16-bit little-endian');
check(s.start([wram([0x12, 0x34])], { width: 16, signed: false, bigEndian: true }, 0x1234).matches === 1, '16-bit big-endian');
check(s.start([wram([1]), hram([2, 0, 0])], { ...u8, width: 16 }, 0x0201).matches === 0, 'a value never spans two regions');
check(s.start([wram([0, 0x78, 0x56, 0x34, 0x12])], { ...u8, width: 32 }, 0x12345678).matches === 1, '32-bit unaligned');
check(s.start([wram([0xff, 0xff, 0xff, 0xff])], { ...u8, width: 32, signed: true }, -1).matches === 1 && s.page(0, 1)[0].current === -1, '32-bit signed -1');

s.start([wram([250, 3, 10])], u8);
check(s.next([wram([4, 249, 10])], 'inc', 10).matches === 1 && at(s) === 'wram+0', 'increase wraps: 250 -> 4 is +10');
s.undo();
check(s.next([wram([4, 249, 10])], 'dec', 10).matches === 1 && at(s) === 'wram+1', 'decrease wraps: 3 -> 249 is -10');
s.start([wram([1, 200])], u8);
check(s.next([wram([200, 1])], 'gt').matches === 1 && at(s) === 'wram+0', 'unsigned greater');
s.start([wram([1, 200])], { ...u8, signed: true });
check(s.next([wram([200, 1])], 'gt').matches === 1 && at(s) === 'wram+1', 'signed greater (-56 -> 1)');
check(s.page(0, 1)[0].previous === -56, 'signed preview');
s.start([wram([1, 2])], u8);
check(s.next([wram([1, 3])], 'changed').matches === 1, 'changed');
s.undo();
check(s.next([wram([1, 3])], 'unchanged').matches === 1, 'unchanged');
check(s.next([hram([1, 3])], 'eq').matches === 0, 'a region that disappears drops its candidates');
check(throws(() => s.start([wram([0])], u8, 256)) && throws(() => s.next([wram([0])], 'inc')), 'out of range and missing value are refused');
check(throws(() => new ScanSession().next([], 'eq')), 'next before start is refused');

s.start([wram([0])], u8);
for (let i = 0; i < 30; i++) s.next([wram([0])], 'unchanged');
let undone = 0;
while (s.undo().canUndo) undone++;
check(undone === 18, 'undo stack is capped at 20 passes');

// 256 KB, the size of GBA EWRAM.
const big = new Uint8Array(0x40000);
for (let i = 0; i < big.length; i++) big[i] = (i * 7) & 255;
const region = [{ id: 'wram' as const, base: 0x02000000, data: big, label: 'EWRAM', writable: true }];
let t = performance.now();
const first = await scanner.start(region, u8);
const startMs = performance.now() - t;
const later = big.slice();
later[123456]++;
t = performance.now();
const second = await scanner.next([{ ...region[0], data: later }], 'unchanged');
const nextMs = performance.now() - t;
check(first.matches === 0x40000 && second.matches === 0x3ffff && big.length === 0x40000, 'worker: start and narrow; the caller keeps its array');
t = performance.now();
const tail = await scanner.page(second.matches - 2, 5);
const pageMs = performance.now() - t;
check(tail.length === 2 && tail[1].offset === 0x3ffff, 'worker: last page');
check((await scanner.page(123455, 2))[1].offset === 123457, 'page skips the removed candidate');
check((await scanner.undo()).matches === 0x40000, 'worker: undo');
let message = '';
try { await scanner.next(region, 'exact'); } catch (e) { message = (e as Error).message; }
check(message === 'Enter a whole number', 'worker: errors come back as rejections');
const pending = scanner.start(region, u8).catch((e: Error) => e.message);
scanner.reset();
check((await pending) === 'Search reset' && (await scanner.page(0, 1)).length === 0, 'reset cancels and clears');
scanner.reset();
console.log(`256 KB through the worker: start ${startMs.toFixed(1)} ms (includes worker spawn), narrow ${nextMs.toFixed(1)} ms, last page ${pageMs.toFixed(1)} ms`);

process.exit(failed ? 1 : 0);
