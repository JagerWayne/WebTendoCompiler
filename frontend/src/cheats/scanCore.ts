// Pure multi-pass RAM search. Candidates are one bit per start offset, so a pass costs a snapshot plus size/8.
import type { RegionId, Width } from '../../../shared/cheatTypes';
import type { Compare, Hit, MemoryRegion, ScanStatus, ScanType } from './types';

export type ScanRegion = Pick<MemoryRegion, 'id' | 'base' | 'data'>;
type Block = ScanRegion & { bits: Uint8Array };
type Pass = { blocks: Block[]; matches: number };

// shortcut: keeps 20 passes (about 6 MB for GBA); raise if anyone needs deeper undo.
const MAX_PASSES = 20;

const reader = (data: Uint8Array, { width, bigEndian }: ScanType) => {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (width === 8) return (o: number) => data[o];
  if (width === 16) return (o: number) => view.getUint16(o, !bigEndian);
  return (o: number) => view.getUint32(o, !bigEndian);
};

const signedValue = (raw: number, width: Width) => (raw << (32 - width)) >> (32 - width);

/** The typed number as raw bits. Signed and unsigned spellings are both accepted; wider numbers are refused. */
function toRaw(value: number | undefined, width: Width): number {
  if (value === undefined || !Number.isInteger(value)) throw new Error('Enter a whole number');
  if (value < -(2 ** (width - 1)) || value >= 2 ** width) throw new Error(`${value} does not fit in ${width} bits`);
  return value < 0 ? value + 2 ** width : value;
}

export class ScanSession {
  private type: ScanType = { width: 8, signed: false, bigEndian: false };
  private passes: Pass[] = [];
  private taken = 0;

  private status(): ScanStatus {
    return { matches: this.passes.at(-1)?.matches ?? 0, passes: this.taken, canUndo: this.passes.length > 1 };
  }

  start(regions: ScanRegion[], type: ScanType, value?: number): ScanStatus {
    const wanted = value === undefined ? undefined : toRaw(value, type.width);
    const bytes = type.width / 8;
    let matches = 0;
    const blocks = regions.map(({ id, base, data }) => {
      const count = Math.max(0, data.length - bytes + 1); // a value never crosses the region end
      const bits = new Uint8Array(Math.ceil(data.length / 8));
      const read = reader(data, type);
      for (let o = 0; o < count; o++)
        if (wanted === undefined || read(o) === wanted) {
          bits[o >> 3] |= 1 << (o & 7);
          matches++;
        }
      return { id, base, data, bits };
    });
    this.type = type;
    this.passes = [{ blocks, matches }];
    this.taken = 1;
    return this.status();
  }

  /**
   * eq/ne/gt/lt/changed/unchanged compare with the previous pass (gt and lt honour `signed`).
   * inc and dec are modular in the value's width, so 8-bit 250 -> 4 is "increased by 10".
   */
  next(regions: ScanRegion[], compare: Compare, value?: number): ScanStatus {
    const last = this.passes.at(-1);
    if (!last) throw new Error('Start a search first');
    const { width, signed } = this.type;
    const bytes = width / 8;
    const n = compare === 'exact' || compare === 'inc' || compare === 'dec' ? toRaw(value, width) : 0;
    const mod = 2 ** width;
    const num = signed ? (v: number) => signedValue(v, width) : (v: number) => v;
    const test: (now: number, was: number) => boolean = {
      exact: (now: number) => now === n,
      eq: (now: number, was: number) => now === was,
      unchanged: (now: number, was: number) => now === was,
      ne: (now: number, was: number) => now !== was,
      changed: (now: number, was: number) => now !== was,
      gt: (now: number, was: number) => num(now) > num(was),
      lt: (now: number, was: number) => num(now) < num(was),
      inc: (now: number, was: number) => (now - was + mod) % mod === n,
      dec: (now: number, was: number) => (was - now + mod) % mod === n,
    }[compare];

    let matches = 0;
    const blocks: Block[] = [];
    for (const old of last.blocks) {
      // A region that vanished or changed size can no longer be compared: its candidates are dropped.
      const region = regions.find((r) => r.id === old.id);
      if (!region || region.data.length !== old.data.length) continue;
      const bits = new Uint8Array(old.bits.length);
      const now = reader(region.data, this.type);
      const was = reader(old.data, this.type);
      for (let i = 0; i < old.bits.length; i++) {
        let set = old.bits[i];
        for (let b = 0; set; b++, set >>= 1) {
          if (!(set & 1)) continue;
          const o = i * 8 + b;
          if (o + bytes <= region.data.length && test(now(o), was(o))) {
            bits[i] |= 1 << b;
            matches++;
          }
        }
      }
      blocks.push({ id: region.id, base: region.base, data: region.data, bits });
    }
    this.passes.push({ blocks, matches });
    if (this.passes.length > MAX_PASSES) this.passes.shift();
    this.taken++;
    return this.status();
  }

  undo(): ScanStatus {
    if (this.passes.length > 1) {
      this.passes.pop();
      this.taken--;
    }
    return this.status();
  }

  /** `current` is the value at the last pass, `previous` at the one before it. */
  page(from: number, count: number): Hit[] {
    const pass = this.passes.at(-1);
    const hits: Hit[] = [];
    if (!pass) return hits;
    const { width, signed } = this.type;
    const before: Pass = this.passes.at(-2) ?? pass;
    let skip = Math.max(0, from);
    for (const block of pass.blocks) {
      const old = before.blocks.find((b) => b.id === (block.id as RegionId)) ?? block;
      const now = reader(block.data, this.type);
      const was = reader(old.data, this.type);
      for (let i = 0; i < block.bits.length && hits.length < count; i++) {
        let set = block.bits[i];
        if (!set) continue;
        if (skip) {
          let ones = 0;
          for (let s = set; s; s &= s - 1) ones++;
          if (skip >= ones) {
            skip -= ones;
            continue;
          }
        }
        for (let b = 0; set && hits.length < count; b++, set >>= 1) {
          if (!(set & 1)) continue;
          if (skip) {
            skip--;
            continue;
          }
          const offset = i * 8 + b;
          const show = (v: number) => (signed ? signedValue(v, width) : v);
          hits.push({ region: block.id, offset, address: block.base + offset, previous: show(was(offset)), current: show(now(offset)) });
        }
      }
    }
    return hits;
  }
}
