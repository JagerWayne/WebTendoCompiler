import { ChevronLeft, ChevronRight, Download, RefreshCw, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CheatEntry } from '../../../../shared/cheatTypes';
import { api, CLASSIC, PLATFORMS, type System } from '../../api';
import { cancelDownload, download, loadFile, remove, useLibrary, type CheatFile, type DbStatus, type Found } from './store';

const REGIONS = ['USA', 'Europe', 'Japan', 'World'];
const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
const PHASE = { download: 'Downloading', extract: 'Extracting', index: 'Indexing' };

function ProgressBar() {
  const { progress } = useLibrary();
  const bytes = progress?.phase === 'download';
  const known = !!progress?.total;
  const text = !progress ? 'Starting…'
    : `${PHASE[progress.phase]}… ${bytes ? mb(progress.received) : progress.received.toLocaleString()}${known ? ` of ${bytes ? mb(progress.total) : progress.total.toLocaleString()} (${Math.floor((progress.received / progress.total) * 100)}%)` : ''}`;
  return (
    <div className="flex w-full flex-col gap-1">
      <progress className="h-2 w-full" aria-label="Cheat pack download" {...(known ? { value: progress.received, max: progress.total } : {})} />
      <div className="flex items-center justify-between gap-2 text-xs text-muted">
        <span className="min-w-0 truncate">{text}</span>
        <button type="button" className="btn px-2 py-0.5" onClick={cancelDownload}><X size={13} /> Cancel</button>
      </div>
    </div>
  );
}

function Preview({ file, onImport }: { file: CheatFile; onImport: (entries: CheatEntry[]) => void }) {
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [done, setDone] = useState('');
  const send = (entries: CheatEntry[]) => {
    onImport(entries);
    setDone(`Imported ${entries.length} ${entries.length === 1 ? 'cheat' : 'cheats'}.`);
  };
  const toggle = (i: number) => {
    const next = new Set(picked);
    if (!next.delete(i)) next.add(i);
    setPicked(next);
  };
  return (
    <div className="flex flex-col gap-2 rounded border border-line p-2" role="group" aria-label={`Cheats in ${file.title}`}>
      <p className="font-medium break-words">{file.title}</p>
      {file.skipped > 0 && <p className="text-xs text-warn">{file.skipped} unreadable {file.skipped === 1 ? 'entry was' : 'entries were'} skipped.</p>}
      <ul className="max-h-56 overflow-auto">
        {file.entries.map((e, i) => (
          <li key={i}>
            <label className="flex cursor-pointer items-start gap-2 rounded px-1 py-0.5 text-xs hover:bg-raised">
              <input type="checkbox" className="mt-0.5" checked={picked.has(i)} onChange={() => toggle(i)} />
              <span className="min-w-0 flex-1 break-words">{e.label || 'Unnamed cheat'}</span>
              <code className="max-w-[45%] break-all font-mono text-muted">{e.code ?? `${e.address.toString(16).toUpperCase()} = ${e.value}`}</code>
            </label>
          </li>
        ))}
      </ul>
      {!file.entries.length && <p className="text-xs text-muted">This file has no usable cheats.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary" disabled={!picked.size} onClick={() => send(file.entries.filter((_, i) => picked.has(i)))}>Import Selected ({picked.size})</button>
        <button type="button" className="btn" disabled={!file.entries.length} onClick={() => send(file.entries)}>Import All</button>
        <span role="status" className="text-xs text-ok">{done}</span>
      </div>
    </div>
  );
}

function Browser({ system, romName, onImport }: Props) {
  const [chosen, setChosen] = useState<System>(system);
  // Following the ROM's title until the user types their own search.
  const [typed, setTyped] = useState<string | null>(null);
  const [region, setRegion] = useState('');
  const [page, setPage] = useState(1);
  const [found, setFound] = useState<{ results: Found[]; total: number; size: number }>();
  const [open, setOpen] = useState<{ path: string; file?: CheatFile }>();
  const [error, setError] = useState('');
  const { version } = useLibrary();
  const query = typed ?? '';

  useEffect(() => {
    setChosen(system);
    setTyped(null);
    setPage(1);
    setOpen(undefined);
  }, [system, romName]);

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      api<{ results: Found[]; total: number }>(`cheats/search?${new URLSearchParams({ console: chosen, q: query, region, page: String(page) })}`).then(
        (r) => {
          if (!current) return;
          // The server owns the page size: the first page tells us what it is.
          setFound((before) => ({ ...r, size: page === 1 ? r.results.length : before?.size ?? r.results.length }));
          setError('');
        },
        (e: Error) => current && setError(e.message),
      );
    }, 200);
    return () => { current = false; clearTimeout(timer); };
  }, [chosen, query, region, page, version]);

  const show = (f: Found) => {
    if (open?.path === f.path) return setOpen(undefined);
    setOpen({ path: f.path });
    loadFile(f).then(
      (file) => setOpen((o) => (o?.path === f.path ? { path: f.path, file } : o)),
      (e: Error) => { setError(e.message); setOpen(undefined); },
    );
  };
  const reset = () => { setPage(1); setOpen(undefined); };
  const pages = found?.size ? Math.ceil(found.total / found.size) : 1;

  return (
    <div className="flex flex-col gap-2">
      <input
        type="search" className="field w-full text-xs" aria-label="Search cheat files by game title" placeholder="Search by game title"
        value={query} onChange={(e) => { setTyped(e.target.value); reset(); }}
      />
      <div className="flex flex-wrap gap-2">
        <select className="field flex-1 text-xs" aria-label="Console" value={chosen} onChange={(e) => { setChosen(e.target.value as System); reset(); }}>
          {CLASSIC.map((s) => <option key={s} value={s}>{PLATFORMS[s].label}</option>)}
        </select>
        <select className="field flex-1 text-xs" aria-label="Region" value={region} onChange={(e) => { setRegion(e.target.value); reset(); }}>
          <option value="">All regions</option>
          {REGIONS.map((r) => <option key={r}>{r}</option>)}
        </select>
      </div>
      {error && <p role="alert" className="text-xs text-bad">{error}</p>}
      {!found ? !error && <p className="text-xs text-muted">Searching…</p> : (
        <>
          <ul className="max-h-64 overflow-auto">
            {found.results.map((f) => (
              <li key={f.path}>
                <button type="button" className={`flex w-full items-start justify-between gap-2 rounded px-2 py-1 text-left text-xs hover:bg-raised ${open?.path === f.path ? 'bg-raised text-accent' : ''}`} aria-expanded={open?.path === f.path} onClick={() => show(f)}>
                  <span className="min-w-0 break-words">{f.title}</span>
                  <span className="shrink-0 text-muted">{f.region}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between gap-2 text-xs text-muted">
            <button type="button" className="btn px-2 py-0.5" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={13} /></button>
            <span role="status">{found.total ? `${found.total.toLocaleString()} files · page ${page} of ${pages}` : 'No matching cheat files.'}</span>
            <button type="button" className="btn px-2 py-0.5" aria-label="Next page" disabled={page >= pages} onClick={() => setPage(page + 1)}><ChevronRight size={13} /></button>
          </div>
        </>
      )}
      {open && (open.file ? <Preview key={open.path} file={open.file} onImport={onImport} /> : <p className="text-xs text-muted">Loading cheats…</p>)}
    </div>
  );
}

type Props = { system: System; romName?: string; onImport: (entries: CheatEntry[]) => void };

export function CheatLibrary(props: Props) {
  const { version, running, error } = useLibrary();
  const [status, setStatus] = useState<DbStatus>();
  const [statusError, setStatusError] = useState('');

  useEffect(() => {
    let current = true;
    api<DbStatus>('cheats/status', { cache: 'no-store' }).then(
      (s) => current && (setStatus(s), setStatusError('')),
      (e: Error) => current && setStatusError(e.message),
    );
    return () => { current = false; };
  }, [version, running]);

  const count = Object.values(status?.counts ?? {}).reduce((a, b) => a + b, 0);
  const updated = status?.updatedAt ? new Date(status.updatedAt).toLocaleDateString() : '';

  return (
    <section className="flex min-w-0 flex-col gap-2 p-2" aria-label="Cheat library">
      {(error || statusError) && <p role="alert" className="text-xs text-bad">{error || statusError}</p>}
      {running && <ProgressBar />}
      {!status ? !statusError && <p className="text-xs text-muted">Checking the cheat library…</p> : !status.installed ? !running && (
        <div className="flex flex-col items-center gap-2 rounded border border-line bg-raised p-3 text-center">
          <p>No cheat database on this computer yet.</p>
          <button type="button" className="btn btn-primary" onClick={() => void download(false)}><Download size={14} /> Download RetroArch Cheat Pack</button>
          <p className="text-xs text-muted">About 40 MB to download. Only NES, SNES, GB, GBC and GBA cheats are kept, in the cheats folder.</p>
        </div>
      ) : (
        <>
          <Browser {...props} />
          <details className="text-xs text-muted">
            <summary className="cursor-pointer">Database: {count.toLocaleString()} files, {mb(status.bytes)}{updated && `, updated ${updated}`}</summary>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn px-2 py-0.5" disabled={running} onClick={() => void download(true)}><RefreshCw size={13} /> Update Database</button>
              <button
                type="button" className="btn px-2 py-0.5" disabled={running}
                onClick={() => confirm('Delete the downloaded cheat database? Cheats you already imported are kept.') && void remove()}
              ><Trash2 size={13} /> Delete Local Cheats</button>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
