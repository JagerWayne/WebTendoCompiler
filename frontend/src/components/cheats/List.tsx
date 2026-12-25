import { Crosshair, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CheatEntry, RegionId, Width } from '../../../../shared/cheatTypes';
import { engine } from '../../cheats/engine';
import { patchCheat, retryLoad, updateCheats, useCheatStore } from '../../cheats/store';
import { hex, maxOf, parseValue } from './values';

/** Commits on blur or Enter; a rejected value snaps back. */
function Draft({ value, label, className, onCommit }: { value: string; label: string; className: string; onCommit: (text: string) => void }) {
  return (
    <input
      key={value} defaultValue={value} aria-label={label} title={label} className={`field py-0.5 ${className}`}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      onBlur={(e) => {
        const text = e.target.value.trim();
        e.target.value = value;
        if (text !== value) onCommit(text);
      }}
    />
  );
}

export function CheatList({ advanced, onJump }: { advanced: boolean; onJump: (region: RegionId, offset: number) => void }) {
  const { cheats, loading, loadError, saveError } = useCheatStore();
  const [problems, setProblems] = useState<Record<string, string>>({});
  useEffect(() => {
    // The engine finds problems while the game runs, so look again now and then.
    const check = () => {
      const next = engine.problems();
      setProblems((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : { ...next }));
    };
    check();
    const timer = setInterval(check, 1000);
    return () => clearInterval(timer);
  }, [cheats]);

  const jump = (c: CheatEntry) => {
    if (c.region !== undefined && c.offset !== undefined) return onJump(c.region, c.offset);
    const region = engine.snapshot()?.find((r) => c.address >= r.base && c.address < r.base + r.data.length);
    if (region) onJump(region.id, c.address - region.base);
  };

  return (
    <section className="flex flex-col gap-2" aria-label="Cheat list">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Cheats ({cheats.length})</h3>
      {loading && <p role="status" className="text-muted">Loading saved cheats…</p>}
      {loadError && <p role="alert" className="text-bad">{loadError} <button className="btn px-2 py-0.5 text-ink" onClick={retryLoad}>Retry</button></p>}
      {saveError && <p role="alert" className="text-warn">{saveError}</p>}
      {!cheats.length && !loading && <p className="text-muted">No cheats yet. Add one from a search result{advanced ? ', a code or a file' : ''}.</p>}
      <ul className="flex flex-col gap-2">
        {cheats.map((c) => {
          const name = c.label || hex(c.address, 4);
          return (
            <li key={c.id} className={`flex flex-col gap-1 rounded-md border p-2 ${c.enabled ? 'border-accent' : 'border-line'}`}>
              <div className="flex items-center gap-2">
                <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs">
                  <input type="checkbox" role="switch" checked={c.enabled} aria-label={`Enable ${name}`} onChange={(e) => patchCheat(c.id, { enabled: e.target.checked })} />
                  {c.kind === 'raw' && c.mode === 'freeze' ? 'Freeze' : 'On'}
                </label>
                <Draft value={c.label} label="Description" className="min-w-0 flex-1" onCommit={(label) => patchCheat(c.id, { label })} />
                <button className="btn px-1.5 py-0.5" aria-label={`Delete ${name}`} title="Delete" onClick={() => updateCheats((l) => l.filter((x) => x.id !== c.id))}><Trash2 size={13} /></button>
              </div>
              {c.kind === 'code' ? (
                <p className="break-all font-mono text-xs text-muted">{c.code}</p>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {advanced ? (
                    <Draft value={hex(c.address, 4)} label="Address (hex)" className="w-24 font-mono" onCommit={(t) => {
                      const address = parseValue(t, 32, false, true);
                      if (address !== null) patchCheat(c.id, { address, region: undefined, offset: undefined });
                    }} />
                  ) : <span className="font-mono text-muted">at {hex(c.address, 4)}</span>}
                  <span className="text-muted">=</span>
                  <Draft value={String(c.value)} label={`Value of ${name}`} className="w-24 font-mono" onCommit={(t) => {
                    const value = parseValue(t, c.width, false, false);
                    if (value !== null) patchCheat(c.id, { value });
                  }} />
                  {advanced && (
                    <>
                      <select className="field py-0.5" aria-label={`Width of ${name}`} value={c.width} onChange={(e) => {
                        const width = Number(e.target.value) as Width;
                        patchCheat(c.id, { width, value: Math.min(c.value, maxOf(width)) });
                      }}>
                        <option value={8}>8-bit</option><option value={16}>16-bit</option><option value={32}>32-bit</option>
                      </select>
                      <select className="field py-0.5" aria-label={`Mode of ${name}`} value={c.mode} onChange={(e) => patchCheat(c.id, { mode: e.target.value as CheatEntry['mode'] })}>
                        <option value="freeze">Freeze</option><option value="once">Write once</option><option value="conditional">Conditional</option>
                      </select>
                    </>
                  )}
                  <button className="btn px-1.5 py-0.5" aria-label={`Show ${name} in the hex viewer`} title="Jump in hex viewer" onClick={() => jump(c)}><Crosshair size={13} /></button>
                </div>
              )}
              {c.enabled && problems[c.id] && <p role="alert" className="text-xs text-warn">{problems[c.id]}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
