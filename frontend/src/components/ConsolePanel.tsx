import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { LogLine } from '../api';

export type Status = { state: 'idle' | 'running' | 'ok' | 'error'; text: string };

const HINTS: [RegExp, string][] = [
  [/not installed\. Run:/i, 'This console’s tools are missing. Use the Install button in the yellow bar.'],
  [/Undefined symbol|unresolved|undefined reference|Unknown symbol|Undefined macro/i, 'A name is used but never defined. Check the spelling, or add the missing label or function.'],
  [/expected ';'|expected `;'/i, 'A semicolon is missing, usually at the end of the line above.'],
  [/undeclared/i, 'This variable or function was never declared. Declare it before using it.'],
  [/syntax error|Unexpected|expected/i, 'The line could not be understood. Look for a typo on it or just above it.'],
  [/Range error|out of range|too far/i, 'A value or branch is too big for this instruction. Use a shorter jump or a smaller number.'],
  [/overflow|will not fit|no room|Unable to place/i, 'The program no longer fits in the ROM. Remove data or enlarge the memory area in the linker file.'],
];

const LOCATION = /([\w./-]+\.(?:s|asm|c|h|inc|cfg|ld))(?:\((\d+)\)|:(\d+))/;

type Props = { lines: LogLine[]; status: Status; onJump: (file: string, line: number) => void };

export function ConsolePanel({ lines, status, onJump }: Props) {
  const end = useRef<HTMLDivElement>(null);
  // Braces matter: newer Chromium returns a promise here, which React would call as cleanup.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [lines.length]);
  const hint = status.state === 'error'
    ? HINTS.find(([re]) => lines.some((l) => l.stream !== 'cmd' && re.test(l.text)))?.[1]
    : undefined;

  return (
    <section className="panel h-full" aria-label="Build and decompile log">
      <div className="panel-title">
        <span>Log</span>
        <span role="status" className="flex items-center gap-1.5 normal-case">
          {status.state === 'running' && <Loader2 size={14} className="animate-spin" />}
          {status.state === 'ok' && <CheckCircle2 size={14} className="text-ok" />}
          {status.state === 'error' && <XCircle size={14} className="text-bad" />}
          {status.text}
        </span>
      </div>
      {hint && <p className="border-b border-line bg-raised px-3 py-2 text-warn">{hint}</p>}
      <div className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs leading-5" aria-live="polite">
        {!lines.length && <p className="text-muted">Build or decompile output appears here.</p>}
        {lines.map((l, i) => {
          const m = l.stream === 'cmd' ? null : l.text.match(LOCATION);
          const color = l.stream === 'cmd' ? 'text-muted' : /error/i.test(l.text) ? 'text-bad' : /warning/i.test(l.text) ? 'text-warn' : '';
          return (
            <div key={i} className={`whitespace-pre-wrap break-all ${color}`}>
              {l.stream === 'cmd' && '$ '}
              {m ? (
                <>
                  {l.text.slice(0, m.index)}
                  <button className="cursor-pointer underline" onClick={() => onJump(m[1].replace(/^\.\//, ''), Number(m[2] ?? m[3]))}>
                    {m[0]}
                  </button>
                  {l.text.slice(m.index! + m[0].length)}
                </>
              ) : l.text}
            </div>
          );
        })}
        <div ref={end} />
      </div>
    </section>
  );
}
