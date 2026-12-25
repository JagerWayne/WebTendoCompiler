// Module boundaries inside the app. Implementations: engine.ts (bridge), scanner.ts (worker).
import type { CheatEntry, RegionId, Width } from '../../../shared/cheatTypes';

export type MemoryRegion = {
  id: RegionId;
  label: string;
  /** Bus address of offset 0. */
  base: number;
  /** A copy taken at the time of the call. */
  data: Uint8Array;
  /** False when no live pointer could be proven: searchable, but no poke or freeze. */
  writable: boolean;
};

export interface Engine {
  /** null when no game is running. */
  snapshot(): MemoryRegion[] | null;
  poke(region: RegionId, offset: number, value: number, width: Width, bigEndian?: boolean): boolean;
  /** Replaces the active list. Freezing keeps running with no UI mounted and survives a game restart. */
  setCheats(list: CheatEntry[]): void;
  /** Problems per cheat id, e.g. "region not writable" or "core rejected the code". */
  problems(): Record<string, string>;
}

export type Compare = 'exact' | 'eq' | 'ne' | 'gt' | 'lt' | 'changed' | 'unchanged' | 'inc' | 'dec';
export type ScanType = { width: Width; signed: boolean; bigEndian: boolean };
export type Hit = { region: RegionId; offset: number; address: number; previous: number; current: number };
export type ScanStatus = { matches: number; passes: number; canUndo: boolean };

export interface Scanner {
  /** value undefined = unknown initial value. */
  start(regions: MemoryRegion[], type: ScanType, value?: number): Promise<ScanStatus>;
  /** `value` is needed for exact, inc and dec; the other comparisons are against the previous pass. */
  next(regions: MemoryRegion[], compare: Compare, value?: number): Promise<ScanStatus>;
  undo(): Promise<ScanStatus>;
  reset(): void;
  page(from: number, count: number): Promise<Hit[]>;
}
