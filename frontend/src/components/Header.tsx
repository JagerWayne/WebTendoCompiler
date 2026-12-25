import { Bot, Download, Gamepad2, Hammer, Play, Power, RefreshCw } from 'lucide-react';
import { SYSTEMS, type Health, type System } from '../api';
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

export function Header(p: Props) {
  const [dot, label] = PILL[p.connection];
  const online = p.connection === 'online';
  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-panel px-3 py-2">
      <h1 className="flex items-center gap-2 font-semibold"><Gamepad2 size={18} className="text-accent" /> <span className="max-sm:sr-only">WebTendoCompiler</span></h1>
      <div role="group" aria-label="Console" className="flex rounded-md border border-line p-0.5">
        {SYSTEMS.map((s) => {
          const ready = p.health?.toolchains[s.id];
          return (
            <button
              key={s.id}
              aria-pressed={p.system === s.id}
              title={ready === false ? `${s.label}: tools not installed` : `${s.label}: ready`}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition-colors ${p.system === s.id ? 'bg-accent text-base' : 'text-muted hover:text-ink'}`}
              onClick={() => p.onSystem(s.id)}
            >
              {s.label}
              {ready === false && <span className="text-warn" aria-label="not installed">!</span>}
            </button>
          );
        })}
      </div>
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
        <button className="btn px-2" disabled={!online} aria-label="AI agent (OpenCode)" title="AI agent (OpenCode)" onClick={p.onAi}><Bot size={14} /></button>
        <LanButton />
        <button className="btn px-2" disabled={!online} aria-label="Restart server" title="Restart server" onClick={() => p.onServer('restart')}><RefreshCw size={14} /></button>
        <button className="btn px-2" disabled={!online} aria-label="Stop server" title="Stop server" onClick={() => p.onServer('stop')}><Power size={14} /></button>
      </div>
    </header>
  );
}
