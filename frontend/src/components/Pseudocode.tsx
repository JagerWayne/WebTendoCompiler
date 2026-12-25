import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, post, type System } from '../api';

type Arch = 'thumb' | 'arm' | '6502';
type Fn = { address: number; name: string; arch: Arch };
type List = { functions: Fn[]; total: number; page: number; pages: number };
type Result =
  | { status: 'ok'; code: string; cached: boolean }
  | { status: 'timeout' | 'missing' | 'failed'; message: string };
type View = { state: 'idle' } | { state: 'loading'; fn: Fn } | { state: 'done'; fn: Fn; result: Result };

type Props = {
  project: string;
  system: System;
  /** The word last clicked in the assembly; pass a new object for every click. */
  selection?: { word: string };
};

const listUrl = (project: string, q: string, page: number) => `decompile/functions?${new URLSearchParams({ projectId: project, q, page: String(page) })}`;

/** Addresses written into labels, such as sub_08000123, L8000 or $C012. */
const LABEL_ADDRESS = /^(?:sub_|loc_|fn_|func_|L_?|0x|\$)?([0-9a-f]{4,8})$/i;

export function Pseudocode({ project, system, selection }: Props) {
  const [experimental, setExperimental] = useState(false);
  const enabled = system === 'gba' || (system === 'nes' && experimental);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [list, setList] = useState<List>();
  const [listError, setListError] = useState('');
  const [view, setView] = useState<View>({ state: 'idle' });
  const request = useRef(0);

  useEffect(() => {
    request.current++;
    setView({ state: 'idle' });
    setQuery('');
    setPage(1);
    setList(undefined);
  }, [project, system]);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    const timer = setTimeout(() => {
      api<List>(listUrl(project, query, page)).then(
        (l) => current && (setList(l), setListError('')),
        (e: Error) => current && (setList(undefined), setListError(e.message)),
      );
    }, 200);
    return () => { current = false; clearTimeout(timer); };
  }, [project, enabled, query, page]);

  const open = useCallback(async (fn: Fn) => {
    const mine = ++request.current;
    setView({ state: 'loading', fn });
    let result: Result;
    try {
      result = await post<Result>('decompile/function', { projectId: project, address: fn.address, arch: fn.arch });
    } catch (e) {
      result = { status: 'failed', message: (e as Error).message };
    }
    // A later click wins over a slower earlier one.
    if (mine === request.current) setView({ state: 'done', fn, result });
  }, [project]);

  useEffect(() => {
    const word = selection?.word;
    if (!word || !enabled) return;
    const hex = word.match(LABEL_ADDRESS)?.[1];
    const address = hex ? parseInt(hex, 16) : undefined;
    let current = true;
    api<List>(listUrl(project, hex ?? word, 1)).then((l) => {
      if (!current) return;
      const known = l.functions.find((f) => f.name.toLowerCase() === word.toLowerCase() || f.address === address);
      // Ordinary words (mnemonics, registers) resolve to nothing and are ignored.
      if (known) void open(known);
      else if (address !== undefined && /^(sub_|loc_|fn_|func_|L_?)/i.test(word)) void open({ address, name: word, arch: system === 'gba' ? 'thumb' : '6502' });
    }, () => {});
    return () => { current = false; };
  }, [selection]);

  return (
    <section className="panel h-full" aria-label="Pseudocode">
      <div className="panel-title">
        <span>Pseudocode</span>
        {system === 'nes' && (
          <label className="flex items-center gap-1.5 font-normal normal-case">
            <input type="checkbox" checked={experimental} onChange={(e) => setExperimental(e.target.checked)} />
            Experimental
          </label>
        )}
      </div>

      {system !== 'gba' && system !== 'nes' ? (
        <p className="p-3 text-muted">Not available for {system.toUpperCase()}: the bundled decompiler has no support for its processor.</p>
      ) : !enabled ? (
        <p className="p-3 text-muted">6502 pseudocode is experimental. Tick the box above to try it.</p>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {system === 'nes' && <p className="border-b border-line bg-raised px-3 py-1 text-xs text-warn">Experimental and approximate. Check it against the assembly.</p>}
          <div className="flex min-h-0 flex-[2] flex-col gap-2 overflow-auto border-b border-line p-2">
            <input
              type="search" className="field text-xs" aria-label="Search functions by name or address" placeholder="Search functions"
              value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }}
            />
            {listError ? <p role="alert" className="text-bad">{listError}</p> : !list ? <p className="text-muted">Finding functions…</p> : (
              <>
                <ul className="min-h-0 flex-1 overflow-auto">
                  {list.functions.map((f) => {
                    const active = view.state !== 'idle' && view.fn.address === f.address;
                    return (
                      <li key={`${f.arch}-${f.address}`}>
                        <button className={`flex w-full justify-between gap-2 rounded px-2 py-0.5 text-left font-mono text-xs hover:bg-raised ${active ? 'bg-raised text-accent' : ''}`} aria-current={active} onClick={() => void open(f)}>
                          <span className="truncate">{f.name}</span><span className="text-muted">{f.arch}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <div className="flex items-center justify-between gap-2 text-xs text-muted">
                  <button className="btn px-2 py-0.5" aria-label="Previous page" disabled={list.page <= 1} onClick={() => setPage(list.page - 1)}><ChevronLeft size={13} /></button>
                  <span>{list.total.toLocaleString()} functions · page {list.page} of {list.pages}</span>
                  <button className="btn px-2 py-0.5" aria-label="Next page" disabled={list.page >= list.pages} onClick={() => setPage(list.page + 1)}><ChevronRight size={13} /></button>
                </div>
              </>
            )}
          </div>

          <div className="flex min-h-0 flex-[3] flex-col" aria-busy={view.state === 'loading'}>
            <p role="status" className="flex items-center gap-2 px-3 py-1 text-xs text-muted">
              {view.state === 'idle' && 'Pick a function, or click a label in the assembly.'}
              {view.state === 'loading' && <><Loader2 size={13} className="animate-spin motion-reduce:animate-none" /> Decompiling {view.fn.name}…</>}
              {view.state === 'done' && (
                <>
                  <span className="truncate text-ink">{view.fn.name}</span>
                  {view.result.status === 'ok' && view.result.cached && <span className="rounded border border-line px-1">cached</span>}
                  {view.result.status === 'timeout' && <span className="text-warn">Timed out</span>}
                  {view.result.status === 'missing' && <span className="text-warn">Decompiler missing</span>}
                  {view.result.status === 'failed' && <span className="text-bad">Failed</span>}
                </>
              )}
            </p>
            {view.state === 'done' && (view.result.status === 'ok' ? (
              <pre className="min-h-0 flex-1 overflow-auto px-3 pb-3 font-mono text-xs leading-5" tabIndex={0}>{view.result.code}</pre>
            ) : (
              <div className="flex flex-col items-start gap-2 px-3 pb-3">
                <p>{view.result.message}</p>
                {view.result.status !== 'missing' && <button className="btn" onClick={() => void open(view.fn)}>Try again</button>}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
