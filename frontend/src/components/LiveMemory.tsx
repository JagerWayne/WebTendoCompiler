import { Pause, Play, RefreshCw, Search } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { RegionId } from '../../../shared/cheatTypes';
import { engine } from '../cheats/engine';
import { findBytes, runningEmulator, toOffset, toPattern } from '../memory';
import type { System } from '../api';

const POLL_MS = 200; // 5 Hz
const PAGE = 512;
const ROW = 8;

const hex = (v: number, n: number) => v.toString(16).toUpperCase().padStart(n, '0');

type Source = 'usage' | 'rom' | RegionId;
type Snapshot = { id: RegionId; system: System; base: number; data: Uint8Array; previous?: Uint8Array };

const LABELS: Record<Source, string> = {
  usage: 'Bank Usage', rom: 'ROM Bytes', wram: 'Live WRAM', iwram: 'Live IWRAM (GBA)', sram: 'Live SRAM', hram: 'Live HRAM', vram: 'Live VRAM', oam: 'Live OAM/SPR',
};
const live = (s: Source): s is RegionId => s !== 'usage' && s !== 'rom';

// Regions only some consoles have.
const ONLY: Partial<Record<Source, string[]>> = { iwram: ['gba'], hram: ['gb', 'gbc'] };

type Props = { rom: Uint8Array | null; usage: ReactNode; jump?: { region: RegionId; offset: number } };

export function MemoryViewer({ rom, usage, jump: target }: Props) {
  const pending = useRef<number | null>(null);
  const [source, setSource] = useState<Source>('usage');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [notice, setNotice] = useState('');
  const [paused, setPaused] = useState(false);
  const [page, setPage] = useState(0);
  const [mark, setMark] = useState<{ at: number; length: number } | null>(null);
  const [address, setAddress] = useState('');
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const hasData = useRef(false);

  const take = useCallback((id: RegionId) => {
    const emulator = runningEmulator();
    if (!emulator) return setNotice('Start the game to read live memory.');
    let region;
    try {
      region = engine.snapshot()?.find((r) => r.id === id);
    } catch {
      region = undefined;
    }
    if (!region) {
      hasData.current = false;
      setSnapshot(null);
      return setNotice('Live RAM unavailable for this core/state.');
    }
    hasData.current = true;
    setNotice('');
    const { base, data } = region;
    setSnapshot((old) => ({ id, system: emulator.system, base, data, previous: old?.id === id && old.system === emulator.system ? old.data : undefined }));
  }, []);

  useEffect(() => {
    setPage(0);
    setMark(null);
    setMessage('');
    setNotice('');
    setSnapshot(null);
    hasData.current = false;
  }, [source]);

  useEffect(() => {
    if (!live(source) || paused) return;
    const tick = () => {
      // Nothing is read while the viewer is off screen or the game is paused.
      if (document.hidden || !root.current?.checkVisibility()) return;
      if (hasData.current && runningEmulator()?.paused) return;
      take(source);
    };
    tick();
    const timer = setInterval(tick, POLL_MS);
    return () => clearInterval(timer);
  }, [source, paused, take]);

  const view = source === 'rom' ? (rom && { base: 0, data: rom, previous: undefined }) : snapshot?.id === source ? snapshot : null;
  // The ROM's bus address, so "$8000" style jumps work where the mapping is fixed.
  const romBase = rom && rom[0xb2] === 0x96 ? 0x08000000 : 0;
  const base = source === 'rom' ? romBase : (view?.base ?? 0);
  const data = view?.data;
  const pages = data ? Math.max(1, Math.ceil(data.length / PAGE)) : 1;
  const current = Math.min(page, pages - 1);

  const show = (at: number, length: number) => {
    setPage(Math.floor(at / PAGE));
    setMark({ at, length });
  };

  // A jump from the cheat panel: switch region, then scroll once its bytes are here.
  useEffect(() => {
    if (!target) return;
    pending.current = target.offset;
    setPaused(false);
    setSource(target.region);
  }, [target]);
  useEffect(() => {
    const at = pending.current;
    if (at === null || !view || at >= view.data.length) return;
    pending.current = null;
    show(at, 1);
    setMessage(`Showing ${hex(base + at, 6)}.`);
  }, [view, target]);

  const jump = (e: FormEvent) => {
    e.preventDefault();
    if (!data) return;
    const at = toOffset(address, base, data.length);
    if (at === null) return setMessage(`${address || 'Empty'} is not an address in this region.`);
    setMessage(`Showing ${hex(base + at, 6)}.`);
    show(at, 1);
  };

  const search = (e: FormEvent) => {
    e.preventDefault();
    if (!data) return;
    const pattern = toPattern(query);
    if (!pattern) return setMessage('Type hex bytes such as 3F 00, or a decimal value such as #120.');
    const at = findBytes(data, pattern, mark?.at ?? -1);
    if (at < 0) return setMessage('Not found.');
    setMessage(`Found at ${hex(base + at, 6)}.`);
    show(at, pattern.length);
  };

  const rows: ReactNode[] = [];
  if (data) {
    for (let o = current * PAGE; o < Math.min(data.length, (current + 1) * PAGE); o += ROW) {
      const cells = [...data.subarray(o, o + ROW)];
      rows.push(
        <div key={o} className="whitespace-pre">
          <span className="text-muted">{hex(base + o, 6)}  </span>
          {cells.map((v, i) => {
            const at = o + i;
            const marked = mark && at >= mark.at && at < mark.at + mark.length;
            const changed = view?.previous && view.previous[at] !== v;
            // Losing the changed class fades back out; without motion it just switches off.
            return (
              <span key={i}>
                <span className={`rounded-sm motion-safe:transition-colors motion-safe:duration-500 ${marked ? 'bg-accent text-base' : changed ? 'bg-warn/40' : ''}`}>{hex(v, 2)}</span>{' '}
              </span>
            );
          })}
          {'   '.repeat(ROW - cells.length)} {cells.map((v) => (v >= 32 && v < 127 ? String.fromCharCode(v) : '.')).join('')}
        </div>,
      );
    }
  }

  return (
    <div ref={root} className="flex flex-col items-start gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-xs">
          Source
          <select className="field" value={source} onChange={(e) => setSource(e.target.value as Source)}>
            {(Object.keys(LABELS) as Source[]).filter((s) => !ONLY[s] || s === source || ONLY[s]!.includes(runningEmulator()?.system ?? '')).map((s) => <option key={s} value={s}>{LABELS[s]}</option>)}
          </select>
        </label>
        {live(source) && (
          <>
            <button className="btn px-2 py-0.5 text-xs" aria-pressed={paused} onClick={() => setPaused(!paused)}>
              {paused ? <Play size={13} /> : <Pause size={13} />} {paused ? 'Resume' : 'Pause'}
            </button>
            <button className="btn px-2 py-0.5 text-xs" onClick={() => take(source)}><RefreshCw size={13} /> Refresh</button>
          </>
        )}
      </div>
      {source === 'usage' ? (
        <div className="w-full">{usage}</div>
      ) : (
        <>
          {live(source) && notice && <p role="status" className="text-warn">{notice}</p>}
          {source === 'rom' && !rom && <p className="text-muted">Build a ROM or open a binary file.</p>}
          {data && (
            <>
              <div className="flex flex-wrap gap-2 text-xs">
                <form onSubmit={jump} className="flex gap-1">
                  <input className="field w-32 font-mono" aria-label="Jump to address" placeholder={`$${hex(base, 4)}`} value={address} onChange={(e) => setAddress(e.target.value)} />
                  <button className="btn px-2 py-0.5">Go</button>
                </form>
                <form onSubmit={search} className="flex gap-1">
                  <input className="field w-36 font-mono" aria-label="Find hex bytes or #decimal value" placeholder="3F 00 or #120" value={query} onChange={(e) => setQuery(e.target.value)} />
                  <button className="btn px-2 py-0.5" aria-label="Find next"><Search size={13} /> Next</button>
                </form>
              </div>
              <p role="status" className="text-xs text-muted">{message}</p>
              <div className="flex items-center gap-2 text-xs text-muted">
                <button className="btn px-2 py-0.5" disabled={current <= 0} onClick={() => setPage(current - 1)}>Previous</button>
                Page {current + 1} of {pages}
                <button className="btn px-2 py-0.5" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Next</button>
              </div>
              <div className="max-w-full overflow-x-auto font-mono text-xs leading-5">{rows}</div>
            </>
          )}
        </>
      )}
    </div>
  );
}
