import { Bot, ChevronDown, Download, Gamepad2, Hammer, Play, Power, RefreshCw } from 'lucide-react';
import { GROUPS, PLATFORMS, SETUP_FLAG, SYSTEMS, isClassic, type Health, type System } from '../api';
import { LanButton } from './LanModal';

export type Connection = 'online' | 'restarting' | 'stopped' | 'offline';

type Props = {
  system: System;
  health: Health | null;
  connection: Connection;
  advanced: boolean;
  canBuild: boolean;
  download?: string;
  onSystem: (s: System) => void;
  onAdvanced: (v: boolean) => void;
  onBuild: (play: boolean) => void;
  onServer: (action: 'restart' | 'stop') => void;
  onAi: () => void;
};

const PILL: Record<Connection, [string, string]> = {
  online: ['bg-ok', 'Server running'], restarting: ['bg-warn animate-pulse', 'Restarting'],
  stopped: ['bg-bad', 'Server stopped'], offline: ['bg-bad', 'Disconnected'],
};

/** Console switcher: one button showing the current console; the list is grouped and shows each toolchain's state in text too. */
function ConsoleSwitcher({ system, health, onSystem }: Pick<Props, 'system' | 'health' | 'onSystem'>) {
  const current = PLATFORMS[system];
  const toolReady = (s: System) => health?.toolchains[PLATFORMS[s].tool];
  return (
    <details className="relative" onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.removeAttribute('open')}>
      <summary className="btn cursor-pointer list-none gap-1.5 font-medium" aria-label={`Console: ${current.label}`}>
        {current.label} <ChevronDown size={14} />
      </summary>
      <div role="group" aria-label="Console" className="absolute left-0 top-full z-30 mt-1 w-[min(20rem,90vw)] rounded-md border border-line bg-panel p-2 shadow-lg">
        {GROUPS.map((group) => (
          <div key={group} className="mb-2 last:mb-0">
            <h2 className="px-1 pb-1 text-xs uppercase tracking-wide text-muted">{group}</h2>
            <ul className="grid grid-cols-2 gap-1">
              {SYSTEMS.filter((s) => PLATFORMS[s].group === group).map((s) => {
                const ready = toolReady(s);
                return (
                  <li key={s}>
                    <button
                      aria-pressed={system === s}
                      className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left ${system === s ? 'bg-accent text-base' : 'hover:bg-raised'}`}
                      onClick={(e) => { onSystem(s); e.currentTarget.closest('details')?.removeAttribute('open'); }}
                    >
                      <span>{PLATFORMS[s].label}</span>
                      {ready !== undefined && (
                        <span className={`text-xs ${ready ? 'text-ok' : 'text-warn'}`}>
                          <span aria-hidden="true">{ready ? '● ' : '▲ '}</span>{ready ? 'Installed' : 'Missing'}
                        </span>
                      )}
                    </button>
                    {ready === false && <code className="block px-2 pt-0.5 text-[11px] text-muted">setup.bat -{SETUP_FLAG[PLATFORMS[s].tool]}</code>}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </details>
  );
}

export function Header(p: Props) {
  const [dot, label] = PILL[p.connection];
  const online = p.connection === 'online';
  const classic = isClassic(p.system);
  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-panel px-3 py-2">
      <h1 className="flex items-center gap-2 font-semibold"><Gamepad2 size={18} className="text-accent" /> <span className="max-sm:sr-only">WebTendoCompiler</span></h1>
      <ConsoleSwitcher system={p.system} health={p.health} onSystem={p.onSystem} />
      <button className="btn btn-primary" disabled={!p.canBuild || !online} title="Ctrl+Enter" onClick={() => p.onBuild(true)}><Play size={15} /> Build &amp; Play</button>
      {p.advanced && <button className="btn" disabled={!p.canBuild || !online} onClick={() => p.onBuild(false)}><Hammer size={15} /> Build only</button>}
      {p.download && <a className="btn" href={p.download} download><Download size={15} /> ROM</a>}
      <div className="ml-auto flex items-center gap-2">
        <label className="flex cursor-pointer items-center gap-1.5 text-xs">
          <input type="checkbox" role="switch" checked={p.advanced} onChange={(e) => p.onAdvanced(e.target.checked)} />
          Advanced
        </label>
        <span role="status" className="flex items-center gap-1.5 rounded-full border border-line px-2 py-1 text-xs">
          <span className={`h-2 w-2 rounded-full ${dot}`} />
          <span className="max-md:sr-only">{label}</span>
        </span>
        <button
          className="btn px-2" disabled={!online || !classic} aria-label="AI agent (OpenCode)"
          title={classic ? 'AI agent (OpenCode)' : 'AI agent supports NES, SNES, GB, GBC and GBA only'} onClick={p.onAi}
        ><Bot size={14} /></button>
        <LanButton />
        <button className="btn px-2" disabled={!online} aria-label="Restart server" title="Restart server" onClick={() => p.onServer('restart')}><RefreshCw size={14} /></button>
        <button className="btn px-2" disabled={!online} aria-label="Stop server" title="Stop server" onClick={() => p.onServer('stop')}><Power size={14} /></button>
      </div>
    </header>
  );
}
