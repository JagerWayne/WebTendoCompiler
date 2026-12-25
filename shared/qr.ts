/** SVG path for a QR module matrix, one unit per module, with the 4-module quiet zone scanners expect. */
export function qrPath(count: number, isDark: (row: number, col: number) => boolean): { d: string; size: number } {
  let d = '';
  for (let r = 0; r < count; r++)
    for (let c = 0; c < count; c++) if (isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
  return { d, size: count + 8 };
}
