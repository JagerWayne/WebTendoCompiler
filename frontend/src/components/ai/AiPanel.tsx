import { Copy, FileDown, Play, RotateCw, Sparkles, Square, SquareTerminal, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { GENRES, type Genre, type NewGame, type OpencodeConfig, type OpencodeStatus, type RomdevStatus } from './types';
import { api, post, PLATFORMS, SYSTEMS, type System } from '../../api';
import { UpdateBadge } from './UpdateBadge';

type Props = {
  system: System;
  project?: string;
  /** A new project was made: open it. */
  onCreated: (project: string) => void;
  onClose: () => void;
};

export function AiPanel({ system, project, onCreated, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [romdev, setRomdev] = useState<RomdevStatus | null>(null);
  const [opencode, setOpencode] = useState<OpencodeStatus | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [smallContext, setSmallContext] = useState(false);
  const [config, setConfig] = useState('');
  const [genre, setGenre] = useState<Genre>('platformer');
  const [target, setTarget] = useState(system);
  const [created, setCreated] = useState('');
  const [name, setName] = useState('');
  const [idea, setIdea] = useState('');
  const [prompt, setPrompt] = useState('');

  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);

  const refresh = useCallback(async () => {
    try {
      const query = project ? `?project=${encodeURIComponent(project)}` : '';
      const [r, o] = await Promise.all([
        api<RomdevStatus>('romdev/status', { cache: 'no-store' }),
        api<OpencodeStatus>(`opencode/status${query}`, { cache: 'no-store' }),
      ]);
      setRomdev(r);
      setOpencode(o);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [project]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, [refresh]);

  const act = async (work: () => Promise<string | void>) => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      setNote((await work()) ?? '');
    } catch (e) {
      setError((e as Error).message);
    }
    await refresh();
    setBusy(false);
  };

  // The clipboard API is missing on plain-HTTP LAN pages; the text is on screen to select instead.
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      return 'Copied.';
    } catch {
      return 'Could not copy. Select the text below and copy it.';
    }
  };

  const control = (action: 'start' | 'stop' | 'restart') =>
    act(async () => {
      const r = await post<RomdevStatus>(`romdev/${action}`);
      if (r.error) throw new Error(r.error);
    });

  const writeConfig = (write: boolean) =>
    act(async () => {
      const r = await post<OpencodeConfig>('opencode/config', { project, smallContext, write });
      setConfig(r.text);
      return write ? `Wrote ${r.path}` : copy(r.text);
    });

  const create = (e: FormEvent) => {
    e.preventDefault();
    setCreated('');
    void act(async () => {
      if (!romdev?.running) {
        const started = await post<RomdevStatus>('romdev/start');
        if (started.error) throw new Error(started.error);
      }
      const r = await post<NewGame>('opencode/new', { name: name.trim(), system: target, genre, idea });
      setPrompt(r.prompt);
      setCreated(`Created ${r.project}. The prompt is saved in ${r.promptFile}.`);
      onCreated(r.project);
    });
  };

  const running = !!romdev?.running;
  return (
    <dialog
      ref={dialog} onClose={onClose} aria-labelledby="ai-title"
      className="m-auto max-h-[92vh] w-[min(34rem,94vw)] overflow-y-auto rounded-lg border border-line bg-panel p-0 text-ink backdrop:bg-black/60"
    >
      <div className="panel-title">
        <h2 id="ai-title">AI Agent / OpenCode</h2>
        <button className="btn px-2 py-0.5" aria-label="Close" onClick={() => dialog.current?.close()}><X size={14} /></button>
      </div>
      <div className="flex flex-col gap-4 p-4">
        <UpdateBadge />
        <p role="status" className="break-all text-muted empty:hidden">{note}</p>

        <form className="flex flex-col gap-2 border-b border-line pb-4" onSubmit={create}>
          <h3 className="font-semibold">New game with AI</h3>
          <input className="field w-full" aria-label="Project name" placeholder="Project name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <label className="flex min-w-0 flex-1 items-center gap-2 text-xs">
              Console
              <select className="field flex-1" value={target} onChange={(e) => setTarget(e.target.value as System)}>
                {SYSTEMS.map((s) => <option key={s} value={s}>{PLATFORMS[s].label}</option>)}
              </select>
            </label>
            <label className="flex min-w-0 flex-1 items-center gap-2 text-xs">
              Game type
              <select className="field flex-1" value={genre} onChange={(e) => setGenre(e.target.value as Genre)}>
                {Object.keys(GENRES).map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </label>
          </div>
          <textarea className="field h-20" aria-label="Game idea" placeholder="Describe your game (optional)" maxLength={4000} value={idea} onChange={(e) => setIdea(e.target.value)} />
          <button className="btn btn-primary self-start" disabled={busy || !romdev?.installed}><Sparkles size={14} /> {busy ? 'Working…' : 'Create game'}</button>
          {error && <p role="alert" className="text-bad">{error}</p>}
          <p role="status" className="text-muted empty:hidden">{created}</p>
          {prompt && (
            <>
              <textarea readOnly aria-label="Starter prompt" className="field h-32 font-mono text-xs" value={prompt} />
              <button type="button" className="btn self-start" onClick={async () => setNote(await copy(prompt))}><Copy size={14} /> Copy prompt</button>
            </>
          )}
        </form>

        <section aria-label="romdev server" className="flex flex-col gap-2">
          <p>
            romdev: <strong>{!romdev ? 'checking…' : !romdev.installed ? 'not installed' : running ? `running on port ${romdev.port}` : 'stopped'}</strong>
          </p>
          {romdev && !romdev.installed && <p className="text-muted">Install it by running <code>setup.bat -Romdev</code>, then reopen this panel.</p>}
          {romdev?.error && <p className="text-bad">{romdev.error}</p>}
          <div className="flex flex-wrap gap-2">
            <button className="btn" disabled={busy || !romdev?.installed || running} onClick={() => control('start')}><Play size={14} /> Start</button>
            <button className="btn" disabled={busy || !running} onClick={() => control('stop')}><Square size={14} /> Stop</button>
            <button className="btn" disabled={busy || !running} onClick={() => control('restart')}><RotateCw size={14} /> Restart</button>
          </div>
          {opencode && (
            <p className="text-xs text-muted">
              MCP endpoint: <code className="select-all break-all">{opencode.endpoint}</code><br />
              Console lock: {opencode.console ? opencode.console.toUpperCase() : 'all consoles'}
            </p>
          )}
        </section>

        <section aria-label="OpenCode" className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={smallContext} onChange={(e) => setSmallContext(e.target.checked)} />
            Smaller-context model (shorter tool descriptions)
          </label>
          <div className="flex flex-wrap gap-2">
            <button className="btn" disabled={busy || !project} onClick={() => writeConfig(false)}><Copy size={14} /> Copy config</button>
            <button className="btn" disabled={busy || !project} onClick={() => writeConfig(true)}><FileDown size={14} /> Write opencode.jsonc</button>
            <button
              className="btn btn-primary" disabled={busy || !project || !opencode?.cli}
              onClick={() => act(async () => { await post('opencode/launch', { project }); return 'OpenCode opened in a new window.'; })}
            >
              <SquareTerminal size={14} /> Launch OpenCode
            </button>
          </div>
          {!project && <p className="text-xs text-muted">Open or create a project to use these.</p>}
          {opencode && !opencode.cli && <p className="text-xs text-muted">Launch is unavailable: the OpenCode CLI was not found on this PC.</p>}
          {config && <textarea readOnly aria-label="opencode.jsonc contents" className="field h-32 w-full font-mono text-xs" value={config} />}
        </section>

      </div>
    </dialog>
  );
}
