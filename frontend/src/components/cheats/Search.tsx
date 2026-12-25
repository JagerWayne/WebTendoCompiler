import { Crosshair, PenLine, Plus, RotateCcw, Search as SearchIcon, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { RegionId, Width } from '../../../../shared/cheatTypes';
import type { ClassicSystem } from '../../api';
import { engine } from '../../cheats/engine';
import { scanner } from '../../cheats/scanner';
import { newId, setSearch, updateCheats, useCheatStore } from '../../cheats/store';
import type { Compare, Hit, MemoryRegion, ScanStatus, ScanType } from '../../cheats/types';
import { hex, maxOf, parseValue, REGIONS, swapBytes, unsigned } from './values';

const ROW = 32;
const COMPARES: [Compare, string][] = [
  ['exact', 'Exact value'], ['eq', 'Equal to last'], ['ne', 'Not equal to last'], ['gt', 'Greater than last'], ['lt', 'Less than last'],
  ['changed', 'Changed'], ['unchanged', 'Unchanged'], ['inc', 'Increased by N'], ['dec', 'Decreased by N'],
];
const needsValue = (c: Compare) => c === 'exact' || c === 'inc' || c === 'dec';
const isRam = (id: RegionId) => id !== 'vram' && id !== 'oam';
const NOT_RUNNING = 'No game is running. Start it with Build & Play, then search.';

export type Running = Pick<MemoryRegion, 'id' | 'label' | 'writable'>[] | null;

function liveRegions(): MemoryRegion[] {
  const all = engine.snapshot();
  if (!all) throw new Error(NOT_RUNNING);
  return all;
}

/** Runs one scanner call with busy and error state. */
async function pass(work: () => Promise<ScanStatus | null>) {
  setSearch({ busy: true, error: '' });
  try {
    const status = await work();
    setSearch({ busy: false, status, scrollTop: 0, revision: Date.now() });
  } catch (e) {
    setSearch({ busy: false, error: (e as Error).message });
  }
}

export function Search({ system, advanced, running, onJump }: { system: ClassicSystem; advanced: boolean; running: Running; onJump: (region: RegionId, offset: number) => void }) {
  const { search } = useCheatStore();
  const { input, hexMode, type, compare, status, busy, error } = search;
  const set = setSearch;
  const hexed = advanced && hexMode;
  const inRegions = (all: MemoryRegion[]) => all.filter((r) => (advanced && search.regions ? search.regions.includes(r.id) : isRam(r.id)));

  /** The typed value for the given comparison, or an error message in the panel. */
  const read = (t: ScanType, c: Compare): number | null => {
    const relative = c === 'inc' || c === 'dec';
    const value = parseValue(input, t.width, t.signed && !relative, hexed);
    if (value === null) {
      const low = t.signed && !relative ? -(2 ** (t.width - 1)) : 0;
      set({ error: hexed ? `Type a hex number of up to ${t.width / 4} digits.` : `Type a whole number from ${low} to ${low ? 2 ** (t.width - 1) - 1 : maxOf(t.width)}.` });
    }
    return value;
  };

  const start = (unknown: boolean) => {
    let t = type;
    if (!advanced) {
      // Beginners do not pick a size: take the smallest that holds the number.
      const n = Number(input);
      t = { width: unknown || !(n > 255) ? 8 : n > 65535 ? 32 : 16, signed: false, bigEndian: false };
    }
    const value = unknown ? undefined : read(t, 'exact');
    if (value === null) return;
    set({ type: t });
    void pass(async () => {
      const regions = inRegions(liveRegions());
      if (!regions.length) throw new Error('None of the chosen memory areas is available for this game.');
      return scanner.start(regions, t, value);
    });
  };

  const next = (c: Compare) => {
    const value = needsValue(c) ? read(type, c) : undefined;
    if (value === null) return;
    void pass(() => scanner.next(inRegions(liveRegions()), c, value));
  };

  const reset = () => {
    scanner.reset();
    set({ status: null, error: '', scrollTop: 0 });
  };

  const valueField = (label: string) => (
    <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted">
      {label}
      <input
        className="field w-full min-w-24 font-mono text-sm text-ink" value={input} inputMode={hexed ? 'text' : 'numeric'} placeholder={hexed ? 'e.g. 1F' : 'e.g. 3'}
        onChange={(e) => set({ input: e.target.value, error: '' })}
        onKeyDown={(e) => { if (e.key === 'Enter' && !busy) status ? next(advanced ? compare : 'exact') : start(false); }}
      />
    </label>
  );

  return (
    <section className="flex flex-col gap-2" aria-label="Cheat search">
      {!advanced && (
        <p className="text-muted">
          {status
            ? 'Now change the number in the game (lose a life, spend a coin), then say what happened. Repeat until only a few results are left.'
            : 'Find your current coins or lives: type the number you see in the game, then Search. Games sometimes store lives as one less than shown.'}
        </p>
      )}

      {advanced && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="flex items-center gap-1">Size
            <select className="field py-0.5" value={type.width} disabled={!!status} onChange={(e) => set({ type: { ...type, width: Number(e.target.value) as Width } })}>
              <option value={8}>8-bit</option><option value={16}>16-bit</option><option value={32}>32-bit</option>
            </select>
          </label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={type.signed} disabled={!!status} onChange={(e) => set({ type: { ...type, signed: e.target.checked } })} />Signed</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={type.bigEndian} disabled={!!status} onChange={(e) => set({ type: { ...type, bigEndian: e.target.checked } })} />Big-endian</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={hexMode} onChange={(e) => set({ hexMode: e.target.checked })} />Hex input</label>
          <fieldset className="flex w-full flex-wrap items-center gap-2" disabled={!!status}>
            <legend className="sr-only">Memory areas to search</legend>
            {REGIONS[system].map((id) => {
              const found = running?.find((r) => r.id === id);
              const selected = search.regions ?? REGIONS[system].filter(isRam);
              return (
                <label key={id} className={`flex items-center gap-1 ${running && !found ? 'text-muted line-through' : ''}`}>
                  <input
                    type="checkbox" checked={selected.includes(id)} disabled={!!running && !found}
                    onChange={(e) => set({ regions: e.target.checked ? [...selected, id] : selected.filter((r) => r !== id) })}
                  />
                  {found?.label ?? id.toUpperCase()}
                  {running && !found && <span className="sr-only"> (unavailable)</span>}
                  {found && !found.writable && <span className="text-warn">(read only)</span>}
                </label>
              );
            })}
          </fieldset>
          {running && REGIONS[system].some((id) => !running.some((r) => r.id === id)) && (
            <p className="w-full text-muted">Crossed-out areas are not available in this emulator core or this game.</p>
          )}
        </div>
      )}

      {!status ? (
        <div className="flex flex-wrap items-end gap-2">
          {valueField(advanced ? 'Value' : 'Number on screen now')}
          <button className="btn btn-primary" disabled={busy} onClick={() => start(false)}><SearchIcon size={14} /> {advanced ? 'Start Search' : 'Search'}</button>
          <button className="btn" disabled={busy} onClick={() => start(true)}>{advanced ? 'Unknown initial value' : 'I don’t know the number'}</button>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          {advanced && (
            <label className="flex flex-col gap-1 text-xs text-muted">
              Compare
              <select className="field text-sm text-ink" value={compare} onChange={(e) => set({ compare: e.target.value as Compare, error: '' })}>
                {COMPARES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
          )}
          {(!advanced || needsValue(compare)) && valueField(advanced ? (compare === 'exact' ? 'Value' : 'N') : 'Number now')}
          <button className="btn btn-primary" disabled={busy} onClick={() => next(advanced ? compare : 'exact')}><SearchIcon size={14} /> Next Scan</button>
          {!advanced && ([['gt', 'It went up'], ['lt', 'It went down'], ['changed', 'It changed'], ['unchanged', 'Same as before']] as const).map(([c, label]) => (
            <button key={c} className="btn" disabled={busy} onClick={() => next(c)}>{label}</button>
          ))}
          <button className="btn" disabled={busy || !status.canUndo} onClick={() => void pass(() => scanner.undo())}><Undo2 size={14} /> Undo</button>
          <button className="btn" disabled={busy} onClick={reset}><RotateCcw size={14} /> Reset</button>
        </div>
      )}

      {busy && <progress className="h-1.5 w-full" aria-label="Scanning memory" />}
      {error && <p role="alert" className="text-bad">{error}</p>}
      <p role="status" className="text-xs text-muted">
        {status ? `${status.matches.toLocaleString()} ${status.matches === 1 ? 'match' : 'matches'} after ${status.passes} ${status.passes === 1 ? 'scan' : 'scans'}` : ''}
      </p>
      {status && status.matches > 0 && <Results advanced={advanced} running={running} onJump={onJump} />}
    </section>
  );
}

/** Only the rows in view are fetched and rendered. */
function Results({ advanced, running, onJump }: { advanced: boolean; running: Running; onJump: (region: RegionId, offset: number) => void }) {
  const { search } = useCheatStore();
  const { type, revision, hexMode } = search;
  const total = search.status!.matches;
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(search.scrollTop);
  const [rows, setRows] = useState<{ from: number; hits: Hit[] }>({ from: 0, hits: [] });
  const from = Math.max(0, Math.min(total - 1, Math.floor(top / ROW) - 4));

  useEffect(() => {
    box.current!.scrollTop = search.scrollTop;
    setTop(search.scrollTop);
  }, [revision]);
  useEffect(() => {
    let current = true;
    scanner.page(from, 20).then((hits) => current && setRows({ from, hits }), (e: Error) => current && setSearch({ error: e.message }));
    return () => { current = false; };
  }, [from, revision, total]);

  const digits = type.width / 4;
  const show = (v: number) => (hexMode && advanced ? hex(unsigned(v, type.width), digits) : String(v));
  const preview = (v: number) => `${hex(unsigned(v, type.width), digits)}h, unsigned ${unsigned(v, type.width)}, signed ${unsigned(v, type.width) > maxOf(type.width) / 2 ? unsigned(v, type.width) - 2 ** type.width : unsigned(v, type.width)}`;
  // Saved cheats are little-endian, so a big-endian result has its bytes swapped.
  const stored = (v: number) => (type.bigEndian ? swapBytes(unsigned(v, type.width), type.width) : unsigned(v, type.width));
  const pokeValue = parseValue(search.poke, type.width, type.signed, hexMode && advanced);

  const add = (hit: Hit) =>
    updateCheats((list) => [...list, {
      id: newId(), label: `Value at ${hex(hit.address, 4)}`, enabled: false, kind: 'raw',
      address: hit.address, region: hit.region, offset: hit.offset, width: type.width, value: stored(hit.current), mode: 'freeze',
    }]);
  const poke = (hit: Hit) => {
    const ok = engine.poke(hit.region, hit.offset, unsigned(pokeValue!, type.width), type.width, type.bigEndian);
    setSearch({ error: ok ? '' : 'Could not write there: the game is stopped or this area is read only.' });
  };
  const cols = 'grid grid-cols-[minmax(5.5rem,1.4fr)_minmax(3rem,1fr)_minmax(3rem,1fr)_auto] items-center gap-2 px-2';

  return (
    <>
      <label className="flex items-center gap-2 text-xs text-muted">
        Value to poke
        <input className="field w-28 py-0.5 font-mono text-ink" value={search.poke} onChange={(e) => setSearch({ poke: e.target.value })} />
      </label>
      <div role="table" aria-label="Search results" aria-rowcount={total + 1} className="rounded-md border border-line text-xs">
        <div role="row" aria-rowindex={1} className={`${cols} border-b border-line py-1 font-semibold text-muted`}>
          <span role="columnheader">Address</span><span role="columnheader">Previous</span><span role="columnheader">Current</span><span role="columnheader">Actions</span>
        </div>
        <div
          ref={box} role="rowgroup" tabIndex={0} className="h-64 overflow-auto"
          onScroll={(e) => { setTop(e.currentTarget.scrollTop); setSearch({ scrollTop: e.currentTarget.scrollTop }); }}
        >
          <div className="relative" style={{ height: total * ROW }}>
            {rows.hits.map((hit, i) => {
              const index = rows.from + i;
              const address = hex(hit.address, 4);
              const writable = running?.find((r) => r.id === hit.region)?.writable;
              return (
                <div key={`${hit.region}-${hit.offset}`} role="row" aria-rowindex={index + 2} className={`${cols} absolute inset-x-0 font-mono hover:bg-raised`} style={{ top: index * ROW, height: ROW }}>
                  <span role="cell" className="truncate">{address} <span className="text-muted">{hit.region}</span></span>
                  <span role="cell" className="truncate text-muted">{show(hit.previous)}</span>
                  <span role="cell" className={`truncate ${hit.current !== hit.previous ? 'text-warn' : ''}`} title={preview(hit.current)}>{show(hit.current)}</span>
                  <span role="cell" className="flex gap-1">
                    <button className="btn px-1.5 py-0.5" title="Add to cheat list" aria-label={`Add ${address} to the cheat list`} onClick={() => add(hit)}><Plus size={13} /></button>
                    <button className="btn px-1.5 py-0.5" title="Poke the value above" aria-label={`Write value to ${address}`} disabled={pokeValue === null || !writable} onClick={() => poke(hit)}><PenLine size={13} /></button>
                    <button className="btn px-1.5 py-0.5" title="Jump in hex viewer" aria-label={`Show ${address} in the hex viewer`} onClick={() => onJump(hit.region, hit.offset)}><Crosshair size={13} /></button>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}
