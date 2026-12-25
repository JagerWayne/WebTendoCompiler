import { useEffect, useRef, useState } from 'react';
import { decodeTile, tileBytes, tileColours, type TileFormat } from '../../../shared/tiles';
import type { RegionId } from '../../../shared/cheatTypes';
import { isClassic, type ClassicSystem, type Region, type RomHeader, type System } from '../api';
import { MemoryViewer } from './LiveMemory';

export type Binary = { label: string; data: Uint8Array };

const FORMATS: TileFormat[] = ['2bpp-nes', '2bpp-gb', '4bpp-snes', '4bpp-gba'];
export const DEFAULT_FORMAT: Record<ClassicSystem, TileFormat> = { nes: '2bpp-nes', gb: '2bpp-gb', gbc: '2bpp-gb', snes: '4bpp-snes', gba: '4bpp-gba' };
/** Tile format for a console. Newer consoles have no tile view, so their value is only a placeholder. */
export const formatFor = (s: System): TileFormat => (isClassic(s) ? DEFAULT_FORMAT[s] : DEFAULT_FORMAT.nes);
function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  return (
    <div className="flex items-center gap-2 text-xs text-muted">
      <button className="btn px-2 py-0.5" disabled={page <= 0} onClick={() => onPage(page - 1)}>Previous</button>
      Page {page + 1} of {pages}
      <button className="btn px-2 py-0.5" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>Next</button>
    </div>
  );
}

function Tiles({ data, initial }: { data: Uint8Array; initial: TileFormat }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [format, setFormat] = useState(initial);
  const [page, setPage] = useState(0);
  useEffect(() => setFormat(initial), [initial]);
  const perPage = 256;
  const pages = Math.max(1, Math.ceil(data.length / (tileBytes(format) * perPage)));
  const current = Math.min(page, pages - 1);

  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!;
    const image = ctx.createImageData(128, 128);
    for (let t = 0; t < perPage; t++) {
      const offset = (current * perPage + t) * tileBytes(format);
      if (offset >= data.length) break;
      decodeTile(data, offset, format).forEach((v, i) => {
        const x = (t % 16) * 8 + (i % 8);
        const y = Math.floor(t / 16) * 8 + Math.floor(i / 8);
        const shade = (v * 255) / (tileColours(format) - 1);
        image.data.set([shade, shade, shade, 255], (y * 128 + x) * 4);
      });
    }
    ctx.putImageData(image, 0, 0);
  }, [data, format, current]);

  return (
    <div className="flex flex-col items-start gap-2">
      <label className="flex items-center gap-2 text-xs">
        Format
        <select className="field" value={format} onChange={(e) => setFormat(e.target.value as TileFormat)}>
          {FORMATS.map((f) => <option key={f}>{f}</option>)}
        </select>
      </label>
      <canvas ref={canvas} width={128} height={128} className="w-full max-w-[384px] [image-rendering:pixelated]" aria-label="Tile sheet in greyscale" />
      <Pager page={current} pages={pages} onPage={setPage} />
    </div>
  );
}

type Props = { header?: RomHeader; binary: Binary | null; stats: Region[]; format: TileFormat; advanced: boolean; jump?: { region: RegionId; offset: number } };

export function Inspector({ header, binary, stats, format, advanced, jump }: Props) {
  const tabs = advanced ? ['Header', 'Memory', 'Tiles'] : ['Header', 'Memory'];
  const [tab, setTab] = useState('Header');
  const active = tabs.includes(tab) ? tab : 'Header';
  useEffect(() => {
    if (jump) setTab('Memory');
  }, [jump]);
  return (
    <section className="panel h-full" aria-label="ROM inspector">
      <div role="tablist" className="flex border-b border-line">
        {tabs.map((t) => (
          <button key={t} role="tab" aria-selected={active === t} className="tab" onClick={() => setTab(t)}>{t}</button>
        ))}
        <span className="ml-auto self-center truncate px-3 text-xs text-muted">{binary?.label}</span>
      </div>
      <div role="tabpanel" className="min-h-0 flex-1 overflow-auto p-3">
        {active === 'Header' && (header ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted">console</dt><dd>{header.system.toUpperCase()}</dd>
            {Object.entries(header.fields).map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted">{k}</dt>
                <dd>{typeof v === 'boolean' ? (v ? 'yes' : 'no') : v}</dd>
              </div>
            ))}
          </dl>
        ) : <p className="text-muted">Build or decompile to see the ROM header.</p>)}
        {active === 'Memory' && <MemoryViewer jump={jump} rom={binary?.data ?? null} usage={stats.length ? (
          <ul className="flex flex-col gap-3">
            {stats.map((s) => (
              <li key={s.region}>
                <div className="flex justify-between text-xs"><span>{s.region}</span><span className="text-muted">{s.used.toLocaleString()} / {s.size.toLocaleString()} bytes</span></div>
                <meter className="h-3 w-full" min={0} max={s.size} value={s.used} aria-label={`${s.region} usage`} />
              </li>
            ))}
          </ul>
        ) : <p className="text-muted">Bank usage appears after a build.</p>} />}
        {active === 'Tiles' && !binary && <p className="text-muted">Build a ROM or open a binary file.</p>}
        {active === 'Tiles' && binary && <Tiles data={binary.data} initial={format} />}
      </div>
    </section>
  );
}
