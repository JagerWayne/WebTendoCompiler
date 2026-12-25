// Pure value parsing and saved-list validation. No DOM, so values.check.ts can run it.
import type { CheatEntry, RegionId, Width } from '../../../../shared/cheatTypes';

export const maxOf = (width: Width) => 2 ** width - 1;
export const hex = (v: number, digits: number) => (v >>> 0).toString(16).toUpperCase().padStart(digits, '0');
/** The raw bits of a value that may be negative. */
export const unsigned = (v: number, width: Width) => (v < 0 ? v + 2 ** width : v);
export const swapBytes = (v: number, width: Width) => {
  let out = 0;
  for (let i = 0; i < width / 8; i++) out = out * 256 + (Math.floor(v / 256 ** i) % 256);
  return out;
};

/** A typed number that fits the width, or null. Hex is read as raw bits, so "FF" is -1 when signed. */
export function parseValue(text: string, width: Width, signed: boolean, hexMode: boolean): number | null {
  const t = text.trim();
  if (!(hexMode ? /^(0x|\$)?[0-9a-f]+$/i : /^-?\d+$/).test(t)) return null;
  const n = hexMode ? parseInt(t.replace(/^(0x|\$)/i, ''), 16) : Number(t);
  if (!signed) return n >= 0 && n <= maxOf(width) ? n : null;
  const half = 2 ** (width - 1);
  if (hexMode) return n > maxOf(width) ? null : n >= half ? n - 2 ** width : n;
  return n >= -half && n < half ? n : null;
}

export const REGIONS: Record<string, RegionId[]> = {
  nes: ['wram', 'sram', 'vram', 'oam'], snes: ['wram', 'sram', 'vram', 'oam'],
  gb: ['wram', 'hram', 'sram', 'vram', 'oam'], gbc: ['wram', 'hram', 'sram', 'vram', 'oam'],
  gba: ['wram', 'iwram', 'sram', 'vram', 'oam'],
};

const int = (v: unknown, max: number) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;

/** The list if every entry is well formed, else null: dropping bad entries would delete them on the next save. */
export function validCheats(data: unknown): CheatEntry[] | null {
  if (!Array.isArray(data)) return null;
  const ok = data.every((c) =>
    c && typeof c.id === 'string' && typeof c.label === 'string' && typeof c.enabled === 'boolean'
    && (c.kind === 'raw' || (c.kind === 'code' && typeof c.code === 'string'))
    && [8, 16, 32].includes(c.width) && int(c.address, 0xffffffff) && int(c.value, maxOf(c.width))
    && ['freeze', 'once', 'conditional'].includes(c.mode)
    && (c.compare === undefined || int(c.compare, 0xffffffff))
    && (c.offset === undefined || int(c.offset, 0xffffff))
    && (c.region === undefined || ['wram', 'iwram', 'sram', 'hram', 'vram', 'oam'].includes(c.region)));
  return ok ? (data as CheatEntry[]) : null;
}
