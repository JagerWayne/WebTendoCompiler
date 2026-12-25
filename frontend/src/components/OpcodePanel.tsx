import { ChevronDown, ChevronUp, Copy, MessageSquareText, MessageSquareOff, Pin, PinOff, Search } from 'lucide-react';
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type Ref } from 'react';
import type { System } from '../api';
import { DIRECTIVES } from '../data/opcodes/directives';
import { toolchain } from '../data/opcodes/match';
import type { CpuSet, Op } from '../data/opcodes/types';
import { FLAG_STYLE, type Inspection } from '../opcodeHelp';
import { Splitter } from './Splitter';

export type HelperHandle = {
  /** Follows the cursor; ignored while pinned. */
  inspect: (found: Inspection) => void;
  /** An explicit request: opens the panel too. */
  show: (found: Inspection) => void;
  toggle: () => void;
};

type Props = {
  ref: Ref<HelperHandle>;
  system: System;
  cpu: CpuSet | null;
  /** False for C, linker scripts and other files without instructions. */
  assembly: boolean;
  tooltips: boolean;
  onTooltips: (v: boolean) => void;
  height: number;
  onHeight: (v: number) => void;
  open: boolean;
  onOpen: (v: boolean) => void;
};

export function TooltipToggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button className="btn whitespace-nowrap px-2 py-0.5 text-xs font-normal normal-case" aria-pressed={on} title="Opcode tooltips (Alt+T)" onClick={() => onChange(!on)}>
      {on ? <MessageSquareText size={13} /> : <MessageSquareOff size={13} />}
      <span className="max-sm:sr-only"><span className="@max-lg:hidden">Opcode </span>Tooltips: {on ? 'ON' : 'OFF'}</span>
    </button>
  );
}

function Details({ found, cpu }: { found: Inspection; cpu: CpuSet }) {
  const { op, matched } = found;
  const current = useRef<HTMLTableRowElement>(null);
  const form = op.forms[matched[0] ?? 0];
  useEffect(() => {
    // Scroll the table only: scrollIntoView would drag the panel and the page along.
    const row = current.current;
    const box = row?.closest('div');
    if (row && box) box.scrollTop = row.offsetTop - box.clientHeight / 2;
  }, [found.key]);

  return (
    <div className="space-y-3">
      <div>
        <p>{op.description}</p>
        {op.operation && <pre className="mt-1 whitespace-pre-wrap font-mono text-xs text-accent">{op.operation}</pre>}
        {found.note && <p className="mt-1 text-warn">{found.note}</p>}
      </div>

      {form && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          <span><span className="text-muted">{form.state ? 'Encoding ' : 'Opcode '}</span><code className="font-mono">{form.hex}</code></span>
          <span><span className="text-muted">Bytes </span>{form.bytes}</span>
          <span><span className="text-muted">Cycles </span>{form.cycles}</span>
          {!matched.length && <span className="text-muted">(first form shown)</span>}
          <span className="flex flex-wrap gap-1" aria-label="Status flags">
            {cpu.flagNames.map((name, i) => {
              const value = form.flags[i] ?? '-';
              return (
                <span key={name} className={`rounded border px-1 font-mono ${FLAG_STYLE[value][1]}`} title={FLAG_STYLE[value][0]} aria-label={`${name} ${FLAG_STYLE[value][0]}`}>
                  {name}:{value === '*' ? '↕' : value}
                </span>
              );
            })}
          </span>
        </div>
      )}

      {op.forms.length > 0 && (
        <div className="relative max-h-48 overflow-auto rounded border border-line">
          <table className="w-full whitespace-nowrap text-left text-xs">
            <caption className="sr-only">All forms of {op.mnemonic}</caption>
            <thead className="sticky top-0 bg-raised text-muted">
              <tr>{['Syntax', 'Mode', 'Opcode', 'Bytes', 'Cycles'].map((h) => <th key={h} scope="col" className="px-2 py-1 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody className="font-mono">
              {op.forms.map((f, i) => {
                const hit = matched.includes(i);
                return (
                  <tr key={i} ref={i === matched[0] ? current : null} aria-current={hit || undefined} className={hit ? 'bg-accent/20' : ''}>
                    <td className="px-2 py-0.5">{f.syntax}</td><td className="px-2">{f.mode}</td><td className="px-2">{f.hex}</td>
                    <td className="px-2">{f.bytes}</td><td className="px-2">{f.cycles}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {op.examples.map((example) => (
        <div key={example} className="flex items-center gap-2">
          <code className="min-w-0 flex-1 overflow-x-auto rounded bg-base px-2 py-1 font-mono text-xs">{example}</code>
          <button className="btn px-2 py-1" aria-label={`Copy example ${example}`} title="Copy" onClick={() => void navigator.clipboard?.writeText(example)}><Copy size={12} /></button>
        </div>
      ))}
      {op.gotchas.map((g) => <p key={g} className="rounded border-l-2 border-warn bg-raised px-2 py-1">{g}</p>)}
    </div>
  );
}

export function OpcodePanel(p: Props) {
  const [found, setFound] = useState<Inspection | null>(null);
  const [pinned, setPinned] = useState(false);
  const [query, setQuery] = useState('');
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [found?.key]);

  useImperativeHandle(p.ref, () => ({
    inspect: (next) => {
      if (!pinnedRef.current) setFound((now) => (now?.key === next.key ? now : next));
    },
    show: (next) => {
      setFound(next);
      // "View full details" holds the entry until it is unpinned.
      setPinned(true);
      setQuery('');
      p.onOpen(true);
    },
    toggle: () => p.onOpen(!p.open),
  }), [p.open, p.onOpen]);

  useEffect(() => {
    setFound(null);
    setPinned(false);
    setQuery('');
  }, [p.system]);

  const everything = useMemo(() => {
    const byName = new Map<string, Op>();
    for (const op of p.cpu?.ops.values() ?? []) byName.set(op.mnemonic, op);
    for (const [name, op] of DIRECTIVES[toolchain(p.system)]) byName.set(name, op);
    return byName;
  }, [p.cpu, p.system]);

  const pick = (name: string) => {
    const op = everything.get(name)!;
    setFound({ op, matched: [], directive: op.forms.length === 0, key: `pick|${name}`, written: name });
    setQuery('');
    p.onOpen(true);
  };

  const q = query.trim().toLowerCase();
  const results = q
    ? [...everything.values()].filter((o) => o.mnemonic.includes(q) || o.fullName.toLowerCase().includes(q))
      .sort((a, b) => Number(!a.mnemonic.startsWith(q)) - Number(!b.mnemonic.startsWith(q))).slice(0, 40)
    : [];

  return (
    <>
      {p.open && <Splitter axis="y" label="Resize opcode helper" value={p.height} min={100} max={600} direction={-1} onChange={p.onHeight} />}
      <section
        className={`@container flex min-h-0 shrink-0 flex-col border-t border-line ${p.open ? 'h-[var(--help)] max-lg:h-[40vh]' : ''}`}
        style={{ '--help': `${p.height}px` } as CSSProperties}
        aria-label="Opcode helper"
      >
        <div className="panel-title flex-wrap normal-case">
          <span className="flex min-w-0 items-center gap-2" aria-live="polite">
            {found ? (
              <>
                <code className="rounded bg-accent px-1.5 font-mono text-base">{found.op.mnemonic}</code>
                <span className="truncate text-ink">{found.op.fullName}</span>
                <span className="rounded border border-line px-1 font-normal @max-xl:hidden">{found.op.category}</span>
              </>
            ) : <span>Opcode Helper</span>}
            <span className="rounded border border-line px-1">{p.system.toUpperCase()}</span>
          </span>
          <span className="ml-auto flex flex-wrap items-center justify-end gap-1">
            <span className="relative flex items-center">
              <Search size={12} className="pointer-events-none absolute left-1.5" />
              <input
                className="field w-20 py-0.5 pl-6 font-normal" type="search" placeholder="Search" aria-label="Search opcodes" value={query}
                onChange={(e) => { setQuery(e.target.value); p.onOpen(true); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && results[0]) pick(results[0].mnemonic);
                  else if (e.key === 'Escape') setQuery('');
                }}
              />
            </span>
            <TooltipToggle on={p.tooltips} onChange={p.onTooltips} />
            <button className="btn px-2 py-0.5" aria-pressed={pinned} disabled={!found} aria-label="Pin this opcode" title="Pin: keep this opcode while you move around" onClick={() => setPinned(!pinned)}>
              {pinned ? <PinOff size={13} /> : <Pin size={13} />}
            </button>
            <button className="btn px-2 py-0.5" aria-expanded={p.open} aria-label={p.open ? 'Collapse opcode helper' : 'Expand opcode helper'} title="Collapse or expand (Alt+P)" onClick={() => p.onOpen(!p.open)}>
              {p.open ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
            </button>
          </span>
        </div>
        {p.open && (
          <div ref={body} className="relative min-h-0 flex-1 overflow-auto p-3">
            {q ? (
              results.length ? (
                <ul>
                  {results.map((o) => (
                    <li key={o.mnemonic}>
                      <button className="flex w-full gap-3 rounded px-2 py-1 text-left hover:bg-raised" onClick={() => pick(o.mnemonic)}>
                        <code className="w-20 shrink-0 font-mono text-accent">{o.mnemonic}</code><span className="truncate text-muted">{o.fullName}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-muted">No instruction or directive matches “{query}”.</p>
            ) : !p.cpu ? (
              <p className="text-muted">Loading the opcode reference…</p>
            ) : found ? (
              <Details found={found} cpu={p.cpu} />
            ) : (
              <div className="space-y-3 text-muted">
                <p>{p.assembly ? 'Hover or click any instruction in the editor to inspect it.' : 'Editor help covers assembly files (.s, .asm). You can still search or pick an opcode here.'}</p>
                <div className="flex flex-wrap gap-1">
                  {p.cpu.common.map((name) => <button key={name} className="btn px-2 py-0.5 font-mono text-xs" onClick={() => pick(name)}>{name}</button>)}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </>
  );
}
