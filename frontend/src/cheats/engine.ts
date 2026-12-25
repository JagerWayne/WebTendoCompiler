// Live memory and cheats for the running game.
// The cores export no memory pointers, so each block is found in the emulator's heap and proven by
// writing a byte there and seeing it come back in a savestate.
import type { CheatEntry, RegionId, Width } from '../../../shared/cheatTypes';
import { runningEmulator, stateBlocks, type Block, type GameManager } from '../memory';
import type { Engine, MemoryRegion } from './types';

const LABEL: Record<RegionId, string> = { wram: 'WRAM', iwram: 'IWRAM', sram: 'SRAM', hram: 'HRAM', vram: 'VRAM', oam: 'OAM/SPR' };
// Raw cheats name only an address, so RAM wins where ranges overlap (NES and SNES VRAM/OAM start at 0).
const ORDER: RegionId[] = ['wram', 'iwram', 'sram', 'hram', 'vram', 'oam'];
const PATTERN = 32;

type Run = {
  gm: GameManager;
  since: number;
  /** null until the first savestate has been parsed. */
  blocks: Block[] | null;
  pointers: Map<string, number>;
  attempts: number;
  locating: boolean;
  nextTry: number;
  once: Set<string>;
  codes: string;
};

let run: Run | null = null;
let cheats: CheatEntry[] = [];
let wanted = false;
let ticking = false;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function current() {
  const live = runningEmulator();
  if (!live) return null;
  // A restart builds a new emulator: pointers, applied codes and "once" writes all start over.
  if (run?.gm !== live.gm)
    run = { gm: live.gm, since: performance.now(), blocks: null, pointers: new Map(), attempts: 0, locating: false, nextTry: 0, once: new Set(), codes: '' };
  return { ...live, run };
}

/** Heap offsets of `block` that a savestate proves to be the core's own memory. */
function prove(gm: GameManager, block: Block, state: Uint8Array, at: number): number | null {
  const data = state.subarray(block.at, block.at + block.size);
  const first = data[at];
  const [length, pointer] = gm.functions.saveStateInfo().split('|').map(Number);
  for (let i = gm.Module.HEAPU8.indexOf(first), tries = 0; i >= 0 && tries < 2000; i = gm.Module.HEAPU8.indexOf(first, i + 1)) {
    const heap = gm.Module.HEAPU8;
    let k = 1;
    while (k < PATTERN && heap[i + k] === data[at + k]) k++;
    if (k < PATTERN) continue;
    const start = i - at;
    // The serialised state sits in the same heap and is a copy, not the memory itself.
    if (start < 0 || (start + block.size > pointer && start < pointer + length)) continue;
    let differ = 0;
    for (let j = 0; j < block.size; j++) if (heap[start + j] !== data[j]) differ++;
    if (differ > block.size / 100) continue;
    tries++;
    const before = heap[i];
    heap[i] = before ^ 0x5a;
    const seen = gm.getState()[block.at + at] === (before ^ 0x5a);
    gm.Module.HEAPU8[i] = before;
    if (seen) return start;
  }
  return null;
}

/** A window with varied bytes makes a selective search pattern; null if the block is blank. */
function pattern(data: Uint8Array): number | null {
  let best: number | null = null;
  let score = 1;
  for (let w = 0; w + PATTERN <= data.length; w += PATTERN) {
    // Anchor the pattern on an uncommon byte: the heap is mostly 00 and FF.
    let o = w;
    while (o < w + PATTERN && (data[o] === 0 || data[o] === 255)) o++;
    if (o === w + PATTERN || o + PATTERN > data.length) continue;
    const variety = new Set(data.subarray(o, o + PATTERN)).size;
    if (variety > score) [best, score] = [o, variety];
  }
  return best;
}

async function locate(r: Run, paused: boolean) {
  r.locating = true;
  const { gm } = r;
  const freeze = () => gm.toggleMainLoop(0);
  // Asked each time: the user may pause while this is waiting.
  const thaw = () => { if (!runningEmulator()?.paused) gm.toggleMainLoop(1); };
  try {
    for (const block of r.blocks!) {
      if (r.pointers.has(block.name) || run !== r) continue;
      freeze();
      let state: Uint8Array;
      let found: number | null = null;
      try {
        state = gm.getState();
        const at = pattern(state.subarray(block.at, block.at + block.size));
        if (at !== null) found = prove(gm, block, state, at);
      } finally {
        thaw();
      }
      // Blank memory: plant a marker through a savestate, find it, then put the real state back.
      // States only load while the game runs.
      if (found === null && !paused) {
        const original = gm.getState();
        const marked = original.slice();
        const at = block.name === 'sram' ? 256 : (block.size >> 1) & ~31;
        const marker = Uint8Array.from({ length: PATTERN }, () => 1 + Math.floor(Math.random() * 254));
        marked.set(marker, block.at + at);
        gm.loadState(marked);
        await sleep(100);
        freeze();
        try {
          const now = gm.getState();
          if (marker.every((v, i) => now[block.at + at + i] === v)) found = prove(gm, block, now, at);
        } finally {
          // States only load in a running core, so take the marker out by hand too.
          if (found !== null) gm.Module.HEAPU8.set(original.subarray(block.at + at, block.at + at + PATTERN), found + at);
          thaw();
          gm.loadState(original);
        }
        await sleep(100);
      }
      if (found !== null) r.pointers.set(block.name, found);
    }
  } finally {
    // A paused core cannot load the marker state, so a paused pass does not use up a try.
    if (!paused) r.attempts++;
    r.nextTry = performance.now() + 3000;
    r.locating = false;
  }
}

type Spot = { block: Block; region: Block['regions'][number] };
const spots = (r: Run): Spot[] =>
  (r.blocks ?? []).flatMap((block) => block.regions.map((region) => ({ block, region })))
    .sort((a, b) => ORDER.indexOf(a.region.id) - ORDER.indexOf(b.region.id));

/** The live bytes of a region, or null if no pointer was proven. */
function view(r: Run, { block, region }: Spot): Uint8Array | null {
  const pointer = r.pointers.get(block.name);
  if (pointer === undefined) return null;
  const start = pointer + region.off;
  return r.gm.Module.HEAPU8.subarray(start, start + region.size);
}

function write(bytes: Uint8Array, offset: number, value: number, width: Width, bigEndian = false) {
  const size = width / 8;
  for (let i = 0; i < size; i++) bytes[offset + i] = value >>> (8 * (bigEndian ? size - 1 - i : i));
}

/** Bus address to region and offset, including the NES and SNES low-RAM mirrors. */
function resolve(r: Run, system: string, address: number, size: number): { spot: Spot; offset: number } | null {
  if (system === 'nes' && address < 0x2000) address &= 0x7ff;
  if (system === 'snes' && address < 0x2000) address += 0x7e0000;
  let candidates = spots(r);
  // NES and SNES video memory is not on the CPU bus; only poke() by region reaches it.
  if (system === 'nes' || system === 'snes') candidates = candidates.filter((s) => s.region.id !== 'vram' && s.region.id !== 'oam');
  // Game Boy RAM regions are listed at their full banked size, which runs over FE00-FFFE.
  if ((system === 'gb' || system === 'gbc') && address >= 0xfe00) candidates = candidates.filter((s) => s.region.id === 'hram' || s.region.id === 'oam');
  for (const spot of candidates) {
    const offset = address - spot.region.base;
    if (offset >= 0 && offset + size <= spot.region.size) return { spot, offset };
  }
  return null;
}

/** A scan result names its region and offset; anything typed or imported only has a bus address. */
function targetOf(r: Run, system: string, c: CheatEntry) {
  if (c.region === undefined || c.offset === undefined) return resolve(r, system, c.address, c.width / 8);
  const spot = spots(r).find((s) => s.region.id === c.region);
  return spot && c.offset + c.width / 8 <= spot.region.size ? { spot, offset: c.offset } : null;
}

function apply(r: Run, system: string) {
  const codes = cheats.filter((c) => c.enabled && c.kind === 'code' && c.code).map((c) => c.code!);
  const key = codes.join('\n');
  if (key !== r.codes) {
    // Cores ignore "disabled" for a single code, so the whole set is rebuilt.
    r.gm.resetCheat();
    codes.forEach((code, i) => r.gm.setCheat(i, 1, code));
    r.codes = key;
  }
  for (const c of cheats) {
    if (c.kind !== 'raw') continue;
    const id = `${c.id}:${c.address}:${c.width}:${c.value}`;
    if (!c.enabled) { r.once.delete(id); continue; }
    if (c.mode === 'once' && r.once.has(id)) continue;
    const target = targetOf(r, system, c);
    const bytes = target && view(r, target.spot);
    if (!target || !bytes) continue;
    if (c.mode === 'conditional') {
      let now = 0;
      for (let i = c.width / 8 - 1; i >= 0; i--) now = now * 256 + bytes[target.offset + i];
      if (now === (c.value >>> 0) % 2 ** c.width) continue;
    }
    write(bytes, target.offset, c.value, c.width);
    r.once.add(id);
  }
}

function tick() {
  const live = current();
  if (live && !live.run.locating) {
    const r = live.run;
    const now = performance.now();
    const needs = wanted || cheats.some((c) => c.enabled && c.kind === 'raw');
    // Give the game a second to fill its memory before searching for it.
    if (needs && now - r.since > 1000 && now >= r.nextTry && r.attempts < 4) {
      const blocks = (r.blocks ??= stateBlocks(r.gm.getState(), live.system));
      if (!blocks.length) r.attempts = 4;
      else if (blocks.some((b) => !r.pointers.has(b.name))) void locate(r, live.paused);
    }
    if (!r.locating && !live.paused) apply(r, live.system);
  }
  requestAnimationFrame(tick);
}

function start() {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(tick);
}

export const engine: Engine = {
  snapshot() {
    wanted = true;
    start();
    const live = current();
    if (!live) return null;
    const r = live.run;
    let state: Uint8Array | null = null;
    r.blocks ??= stateBlocks((state = r.gm.getState()), live.system);
    return spots(r).map((spot): MemoryRegion => {
      const { block, region } = spot;
      const bytes = view(r, spot);
      const from = block.at + region.off;
      return {
        id: region.id, label: LABEL[region.id], base: region.base, writable: !!bytes,
        data: bytes ? bytes.slice() : (state ??= r.gm.getState()).slice(from, from + region.size),
      };
    });
  },

  poke(id, offset, value, width, bigEndian) {
    const live = current();
    if (!live || live.run.locating) return false;
    const spot = spots(live.run).find((s) => s.region.id === id);
    const bytes = spot && view(live.run, spot);
    if (!bytes || !Number.isInteger(offset) || offset < 0 || offset + width / 8 > bytes.length) return false;
    write(bytes, offset, value, width, bigEndian);
    return true;
  },

  setCheats(list) {
    cheats = list.map((c) => ({ ...c }));
    start();
  },

  problems() {
    const out: Record<string, string> = {};
    const live = current();
    for (const c of cheats) {
      if (!c.enabled) continue;
      if (c.kind === 'code') {
        if (!c.code) out[c.id] = 'no code to apply';
      } else if (!live) out[c.id] = 'start the game to apply this';
      else {
        const target = targetOf(live.run, live.system, c);
        if (target && view(live.run, target.spot)) continue;
        if (live.run.locating || !live.run.attempts) out[c.id] = 'looking for the game’s memory';
        else out[c.id] = target ? 'region not writable' : 'address is not in any RAM region of this game';
      }
    }
    return out;
  },
};
