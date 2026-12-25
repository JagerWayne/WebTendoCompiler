// 8x8 tile decoding, shared by the server (tiles.png) and the browser tile viewer.
export type TileFormat = '2bpp-nes' | '2bpp-gb' | '4bpp-snes' | '4bpp-gba';

export const tileBytes = (f: TileFormat) => (f.startsWith('2bpp') ? 16 : 32);
export const tileColours = (f: TileFormat) => (f.startsWith('2bpp') ? 4 : 16);

/** Returns 64 palette indexes, row by row. Bytes past the end read as 0. */
export function decodeTile(data: Uint8Array, offset: number, format: TileFormat): Uint8Array {
  const out = new Uint8Array(64);
  const at = (i: number) => data[offset + i] ?? 0;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const bit = 7 - x;
      let v: number;
      if (format === '4bpp-gba') v = (at(y * 4 + (x >> 1)) >> ((x & 1) * 4)) & 15;
      else if (format === '2bpp-nes') v = ((at(y) >> bit) & 1) | (((at(y + 8) >> bit) & 1) << 1);
      else {
        v = ((at(y * 2) >> bit) & 1) | (((at(y * 2 + 1) >> bit) & 1) << 1);
        if (format === '4bpp-snes')
          v |= (((at(16 + y * 2) >> bit) & 1) << 2) | (((at(17 + y * 2) >> bit) & 1) << 3);
      }
      out[y * 8 + x] = v;
    }
  }
  return out;
}
