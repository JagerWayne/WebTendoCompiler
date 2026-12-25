import { Code2, FolderOpen, PlayCircle, ScrollText, ScanSearch, Wand2 } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  api, fileUrl, post, readDoc, readFile, stream, PLATFORMS, ROM_EXT, SETUP_FLAG, isClassic,
  type Artifact, type ClassicSystem, type FileInfo, type Health, type Launcher, type LogLine, type Project, type Region, type RomHeader, type System, type ToolId,
} from './api';
import { ConsolePanel, type Status } from './components/ConsolePanel';
import { MatchChip } from './components/cheatlib/MatchChip';
import { importCheats, openCheats } from './cheats/store';
import type { RegionId } from '../../shared/cheatTypes';
import { Editor } from './components/Editor';
import { Emulator, type Built, type Rom } from './components/Emulator';
import { FlagInputs, parseFlags, ToolchainSelect } from './components/FlagInputs';
import { LauncherPath } from './components/LauncherPath';
import { toolchainFor } from '../../shared/argv';
import { Decompile, Files, isBinary } from './components/Files';
import { Header, type Connection } from './components/Header';
import { OpcodePanel, TooltipToggle, type HelperHandle } from './components/OpcodePanel';
import { Pseudocode } from './components/Pseudocode';
import { loadCpu } from './data/opcodes';
import type { CpuSet } from './data/opcodes/types';
import { formatFor, Inspector, type Binary } from './components/Inspector';
import { Splitter } from './components/Splitter';
import type { TileFormat } from '../../shared/tiles';

/** Shown where a feature exists only for the five original consoles. */
const classicOnly = (what: string, system: System) => (
  <p role="status" className="p-3 text-muted">{what} is not available for {PLATFORMS[system].label} yet. It works only for NES, SNES, GB, GBC and GBA. Building and playing still work.</p>
);

const AiPanel = lazy(() => import('./components/ai/AiPanel').then((m) => ({ default: m.AiPanel })));

// Loaded on first use: most sessions never open it.
const Cheats = lazy(() => import('./components/cheats/Cheats').then((m) => ({ default: m.Cheats })));

type Tab = 'Code' | 'Play' | 'Decompile' | 'Logs' | 'Files' | 'Cheats';
type Doc = { project: string; file: string; text: string; dirty: boolean; mtime: string };

const TABS: [Tab, typeof Code2][] = [['Code', Code2], ['Play', PlayCircle], ['Decompile', ScanSearch], ['Logs', ScrollText], ['Files', FolderOpen], ['Cheats', Wand2]];

function useStored<T>(key: string, initial: T) {
  const [value, set] = useState<T>(() => {
    try { return JSON.parse(localStorage.getItem(key)!) ?? initial; } catch { return initial; }
  });
  useEffect(() => localStorage.setItem(key, JSON.stringify(value)), [key, value]);
  return [value, set] as const;
}

const decode = (b: Uint8Array) => new TextDecoder().decode(b);
const mainFile = (files: FileInfo[]) =>
  ['main.c', 'main.s', 'bank_00.asm', 'main.asm', 'game.asm', 'prg0.s'].find((n) => files.some((f) => f.name === n))
  ?? files.find((f) => /^text_.*\.s$/.test(f.name))?.name ?? files.find((f) => !isBinary(f.name))?.name;

export function App() {
  const [saved, setSystem] = useStored<System>('wt.system', 'nes');
  const system: System = saved in PLATFORMS ? saved : 'nes'; // a console that was since removed
  const [advanced, setAdvanced] = useStored('wt.advanced', false);
  const [left, setLeft] = useStored('wt.left', 230);
  const [right, setRight] = useStored('wt.right', 440);
  const [bottom, setBottom] = useStored('wt.bottom', 260);
  const [asFlags, setAsFlags] = useStored('wt.asFlags', '');
  const [ldFlags, setLdFlags] = useStored('wt.ldFlags', '');
  const [newChain, setNewChain] = useStored<'rgbds' | 'gbdk'>('wt.gbChain', 'rgbds');
  const [projectChain, setProjectChain] = useState<'rgbds' | 'gbdk'>('rgbds');
  const [tab, setTab] = useState<Tab>('Code');
  const [lower, setLower] = useState<'Log' | 'Inspector' | 'Cheats'>('Log');
  const [ai, setAi] = useState(false);
  const [romdevProject, setRomdevProject] = useState(false);
  const [jumpTo, setJumpTo] = useState<{ region: RegionId; offset: number }>();

  const [tooltips, setTooltips] = useStored('wt.opTips', true);
  const [helpOpen, setHelpOpen] = useStored('wt.opOpen', true);
  const [helpHeight, setHelpHeight] = useStored('wt.opHeight', 280);
  const [cpu, setCpu] = useState<CpuSet | null>(null);
  const helper = useRef<HelperHandle>(null);

  const [health, setHealth] = useState<Health | null>(null);
  const [connection, setConnection] = useState<Connection>('offline');
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [files, setFiles] = useState<FileInfo[]>([]);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [compare, setCompare] = useState<{ file: string; text: string } | null>(null);
  const [pseudo, setPseudo] = useState(false);
  const [picked, setPicked] = useState<{ word: string }>();
  const [goto, setGoto] = useState<{ line: number }>();
  const [lines, setLines] = useState<LogLine[]>([]);
  const [status, setStatus] = useState<Status>({ state: 'idle', text: 'Ready' });
  const [rom, setRom] = useState<Rom | null>(null);
  const [run, setRun] = useState(0);
  const [stats, setStats] = useState<Region[]>([]);
  const [header, setHeader] = useState<RomHeader>();
  const [binary, setBinary] = useState<Binary | null>(null);
  const [format, setFormat] = useState<TileFormat>(formatFor(system));
  const [built, setBuilt] = useState<Built | null>(null);
  const [launcher, setLauncher] = useState<Launcher | null>(null);
  // The original five: the only ones with disassembly, cheats, memory maps, tiles and ROM import.
  const classic: ClassicSystem | null = isClassic(system) ? system : null;
  const pseudoOn = pseudo && classic !== null;

  const busy = status.state === 'running';
  const log = useCallback((l: LogLine) => setLines((all) => [...all.slice(-1999), l]), []);
  const report = useCallback((e: unknown) => {
    const text = (e as Error).message;
    log({ text, stream: 'err' });
    setStatus({ state: 'error', text });
  }, [log]);
  /** Wraps a UI action so failures land in the log instead of vanishing. */
  const safe = <A extends unknown[]>(fn: (...a: A) => Promise<unknown>) => (...a: A) => void fn(...a).catch(report);

  // The opcode reference is a separate chunk per CPU.
  useEffect(() => {
    let current = true;
    setCpu(null);
    loadCpu(system).then((set) => current && setCpu(set), report);
    return () => { current = false; };
  }, [system, report]);

  // ---- server health and lifecycle ----
  const connectionRef = useRef(connection);
  connectionRef.current = connection;
  const restartedFrom = useRef<number | null>(null);
  useEffect(() => {
    let timer: number;
    let alive = true;
    const poll = async () => {
      try {
        const h = await api<Health>('health', { signal: AbortSignal.timeout(2500) });
        // A locked LAN client gets no toolchain list; the PIN gate takes over.
        if (h.authRequired) throw new Error('locked');
        // While restarting, ignore replies from the process that is about to exit.
        if (restartedFrom.current !== h.pid) {
          restartedFrom.current = null;
          setHealth(h);
          setConnection('online');
        }
      } catch {
        if (connectionRef.current === 'online') setConnection('offline');
      }
      if (alive) timer = window.setTimeout(poll, connectionRef.current === 'online' ? 5000 : 1000);
    };
    poll();
    return () => { alive = false; clearTimeout(timer); };
  }, []);

  // Null when the server has no launcher: the local-emulator controls then stay hidden.
  useEffect(() => {
    if (connection === 'online') api<Launcher>('launcher').then(setLauncher, () => setLauncher(null));
  }, [connection]);

  const server = safe(async (action: 'restart' | 'stop') => {
    if (!confirm(action === 'stop' ? 'Stop the server? You will need start.bat to run it again.' : 'Restart the server?')) return;
    await post(`server/${action}`);
    if (action === 'restart') restartedFrom.current = health?.pid ?? null;
    setConnection(action === 'stop' ? 'stopped' : 'restarting');
  });

  // ---- projects and files ----
  const refreshProjects = useCallback(async () => {
    const list = await api<Project[]>('projects');
    setProjects(list);
    return list;
  }, []);

  const save = useCallback(async (d: Doc) => {
    if (!d.dirty) return;
    const { mtime } = await api<{ mtime: number }>(fileUrl(d.project, d.file), { method: 'PUT', body: d.text, headers: { 'x-wt-base-mtime': d.mtime } });
    setDoc((now) => (now && now.project === d.project && now.file === d.file ? { ...now, mtime: String(mtime), dirty: now.text !== d.text } : now));
  }, []);

  const openFile = async (name: string, file: string) => {
    if (doc) await save(doc);
    if (isBinary(file)) {
      setBinary({ label: file, data: await readFile(name, file) });
      setAdvanced(true);
      setLower('Inspector');
      return;
    }
    setDoc({ project: name, file, ...(await readDoc(name, file)), dirty: false });
    setTab('Code');
  };

  const openProject = async (p: Project, file?: string) => {
    if (doc) await save(doc);
    // The running game belongs to the previous project: its cheats and suggestions must not follow.
    if (p.name !== project?.name) { setRom(null); setRun(0); setBuilt(null); }
    setProject(p);
    setSystem(p.system);
    setCompare(null);
    const list = await api<FileInfo[]>(`projects/${encodeURIComponent(p.name)}`);
    setFiles(list);
    const meta = list.some((f) => f.name === 'project.json') ? JSON.parse(decode(await readFile(p.name, 'project.json'))) : {};
    const tiles = meta.tiles ?? formatFor(p.system);
    const cOnly = list.some((f) => f.name.endsWith('.c')) && !list.some((f) => f.name.endsWith('.asm'));
    setRomdevProject(meta.toolchain === 'romdev');
    setProjectChain((meta.toolchain ?? (cOnly ? 'gbdk' : 'rgbds')) === 'gbdk' ? 'gbdk' : 'rgbds');
    setFormat(tiles);
    setHeader(list.some((f) => f.name === 'header.json') ? JSON.parse(decode(await readFile(p.name, 'header.json'))) : undefined);
    const first = file ?? mainFile(list);
    if (first) {
      setDoc({ project: p.name, file: first, ...(await readDoc(p.name, first)), dirty: false });
    } else setDoc(null);
  };

  const newProject = async (target: System) => {
    let name = `my-${target}-game`;
    for (let n = 2; projects.some((p) => p.name === name); n++) name = `my-${target}-game-${n}`;
    const chosen = prompt('Project name (letters, numbers, dashes):', name)?.trim();
    if (!chosen) return;
    await post('projects', { name: chosen, system: target, toolchain: newChain });
    await refreshProjects();
    await openProject({ name: chosen, system: target });
  };

  // First load after connecting: open the most relevant project, if any.
  const loaded = useRef(false);
  useEffect(() => {
    if (connection !== 'online' || loaded.current) return;
    loaded.current = true;
    refreshProjects()
      .then((list) => { const p = list.find((x) => x.system === system); if (p) return openProject(p); })
      .catch(report);
  });

  const switchSystem = safe(async (s: System) => {
    setSystem(s);
    const next = projects.find((p) => p.system === s);
    if (next) return openProject(next);
    if (doc) await save(doc);
    setRom(null); setRun(0);
    setProject(null); setFiles([]); setDoc(null); setCompare(null); setHeader(undefined); setStats([]); setFormat(formatFor(s));
    setBuilt(null);
  });

  // ---- build, play, decompile ----
  const play = () => { setRun((n) => n + 1); setTab('Play'); };

  const build = safe(async (andPlay: boolean) => {
    if (!project || busy) return;
    if (doc) await save(doc);
    setLines([]);
    setStatus({ state: 'running', text: 'Building' });
    const chain = toolchainFor(project.system, projectChain);
    const [as, ld] = [parseFlags(chain, 'compile', advanced ? asFlags : ''), parseFlags(chain, 'link', advanced ? ldFlags : '')];
    const problems = [...as.errors, ...ld.errors];
    if (problems.length) throw new Error(`Flags not allowed: ${problems.join('; ')}`);
    const r = await stream<{ ok: boolean; jobId: string; url?: string; size?: number; stats?: Region[]; header?: RomHeader; artifacts?: Artifact[]; preview?: string }>(
      'compile',
      JSON.stringify({ system: project.system, project: project.name, asFlags: as.argv, ldFlags: ld.argv }),
      log,
    );
    if (!r.ok) {
      setStatus({ state: 'error', text: 'Build failed' });
      setLower('Log');
      setTab('Logs');
      return;
    }
    const artifacts = r.artifacts ?? [];
    const label = `${project.name} (${(artifacts[0]?.size ?? r.size ?? 0).toLocaleString()} bytes)`;
    setStats(r.stats ?? []);
    setHeader(r.header);
    setBuilt({ system: project.system, jobId: r.jobId, artifacts, label });
    // Builds nothing here can play get the artifact card instead of a player.
    if (PLATFORMS[project.system].core || r.preview) {
      // Classic builds without a preview field play the ROM itself.
      const preview = r.preview ?? (classic ? r.url?.split('/').pop() : undefined);
      if (!preview) throw new Error('The build has no preview to play');
      const url = `/builds/${r.jobId}/${preview}`;
      setRom({ url, system: project.system, label });
      if (classic) setBinary({ label: preview, data: new Uint8Array(await (await fetch(url)).arrayBuffer()) });
    } else {
      setRom(null);
      setRun(0);
    }
    setStatus({ state: 'ok', text: 'Build succeeded' });
    if (andPlay) play();
  });

  const openLocal = safe(async (name: string) => {
    if (!built) return;
    await post('launcher/open', { system: built.system, jobId: built.jobId, name });
    setStatus({ state: 'ok', text: `Opened ${name} in the local emulator` });
  });

  const decompileRom = safe(async (file: File) => {
    if (busy) return;
    if (file.size > 64 << 20) throw new Error('ROM is larger than 64 MB');
    setLines([]);
    setLower('Log');
    setTab('Logs');
    setStatus({ state: 'running', text: `Decompiling ${file.name}` });
    const form = new FormData();
    form.set('rom', file);
    const r = await stream<{ project: string; header: RomHeader; roundTrip: boolean; url: string }>('decompile', form, log);
    await refreshProjects();
    await openProject({ name: r.project, system: r.header.system });
    setRom({ url: r.url, system: r.header.system, label: file.name });
    setBuilt(null);
    setRun(0);
    setStats([]);
    setBinary({ label: file.name, data: new Uint8Array(await file.arrayBuffer()) });
    setStatus({ state: 'ok', text: r.roundTrip ? 'Decompiled; rebuild is identical' : 'Decompiled; rebuild differs' });
  });

  const handheld = system === 'gb' || system === 'gbc';
  const tool: ToolId = handheld && project && projectChain === 'gbdk' ? 'gbdk' : PLATFORMS[system].tool;
  // A ROM's name without the build's byte count; it identifies cheats when there is no project.
  const romName = rom?.label.replace(/ \([\d,.]+ bytes\)$/, '') ?? project?.name;
  useEffect(() => { if (classic) openCheats(classic, project?.name, romName); }, [classic, project?.name, romName]);
  const missing = health && !health.toolchains[tool];
  /** Records the language choice in project.json; sources are not converted. */
  const changeChain = safe(async (chain: 'rgbds' | 'gbdk') => {
    if (!project) return;
    const meta = files.some((f) => f.name === 'project.json') ? JSON.parse(decode(await readFile(project.name, 'project.json'))) : { system: project.system };
    await api(fileUrl(project.name, 'project.json'), { method: 'PUT', body: JSON.stringify({ ...meta, toolchain: chain }, null, 2) });
    setProjectChain(chain);
    if (doc?.file === 'project.json') setDoc(null);
  });

  const install = safe(async () => {
    setLines([]);
    setLower('Log');
    setTab('Logs');
    setStatus({ state: 'running', text: `Installing ${tool.toUpperCase()} tools` });
    await stream('toolchain/install', JSON.stringify({ name: tool }), log);
    setHealth(await api<Health>('health'));
    setStatus({ state: 'ok', text: 'Tools installed' });
  });

  const jump = safe(async (file: string, line: number) => {
    if (!project || !files.some((f) => f.name === file)) return;
    if (doc?.file !== file) await openFile(project.name, file);
    setTab('Code');
    setGoto({ line });
  });

  const fileActions = {
    onNewFile: safe(async () => {
      const name = prompt('New file name:')?.trim();
      if (!project || !name) return;
      if (files.some((f) => f.name === name)) throw new Error(`${name} already exists`);
      await api(fileUrl(project.name, name), { method: 'PUT', body: '' });
      setFiles(await api<FileInfo[]>(`projects/${encodeURIComponent(project.name)}`));
      await openFile(project.name, name);
    }),
    onUpload: safe(async (list: FileList) => {
      if (!project) return;
      for (const f of list) {
        if (files.some((x) => x.name === f.name) && !confirm(`Replace ${f.name}?`)) continue;
        await api(fileUrl(project.name, f.name), { method: 'PUT', body: f });
        if (doc?.file === f.name) setDoc(null);
      }
      setFiles(await api<FileInfo[]>(`projects/${encodeURIComponent(project.name)}`));
    }),
    onDeleteFile: safe(async (name: string) => {
      if (!project || !confirm(`Delete ${name}? This cannot be undone.`)) return;
      await api(fileUrl(project.name, name), { method: 'DELETE' });
      if (doc?.file === name) setDoc(null);
      setFiles(await api<FileInfo[]>(`projects/${encodeURIComponent(project.name)}`));
    }),
    onDeleteProject: safe(async () => {
      if (!project || !confirm(`Delete the project ${project.name} and all its files? This cannot be undone.`)) return;
      await api(`projects/${encodeURIComponent(project.name)}`, { method: 'DELETE' });
      setRom(null); setRun(0); setProject(null); setFiles([]); setDoc(null); setCompare(null);
      await refreshProjects();
    }),
  };

  // Pick up edits made outside the editor, such as by an AI agent: reload clean files, ask about
  // unsaved ones, and play a ROM the agent has just built into the project.
  const [conflict, setConflict] = useState<string>();
  const docRef = useRef(doc);
  docRef.current = doc;
  const builtRom = useRef<{ project: string; mtime: number }>(undefined);
  useEffect(() => {
    setConflict(undefined);
    if (!project || connection !== 'online') return;
    const name = project.name;
    const sync = async () => {
      const list = await api<FileInfo[]>(`projects/${encodeURIComponent(name)}`);
      setFiles((old) => (JSON.stringify(old) === JSON.stringify(list) ? old : list));
      const d = docRef.current;
      const disk = d?.project === name ? list.find((f) => f.name === d.file) : undefined;
      // A poll that overlapped our own save looks like an outside edit; the next one clears it.
      if (d && disk && String(disk.mtime) === d.mtime) setConflict(undefined);
      else if (d && disk) {
        if (d.dirty) setConflict(String(disk.mtime));
        else {
          const fresh = await readDoc(name, d.file);
          setDoc((now) => (now === d ? { ...d, ...fresh } : now));
        }
      }
      // Only the classic consoles auto-play an agent's build; newer targets play from the build button.
      const rom = isClassic(project.system) ? list.find((f) => f.name === `game.${ROM_EXT[project.system]}`) : undefined;
      const seen = builtRom.current;
      builtRom.current = { project: name, mtime: rom?.mtime ?? 0 };
      if (rom && seen?.project === name && rom.mtime !== seen.mtime) {
        setRom({ url: `/api/${fileUrl(name, rom.name)}&v=${rom.mtime}`, system: project.system, label: `${name} (${rom.size.toLocaleString()} bytes)` });
        setRun((n) => n + 1);
      }
    };
    const timer = setInterval(() => void sync().catch(() => {}), 2500);
    return () => clearInterval(timer);
  }, [project, connection]);

  const resolveConflict = safe(async (keepMine: boolean) => {
    if (!doc || !conflict) return;
    setDoc(keepMine ? { ...doc, mtime: conflict } : { ...doc, ...(await readDoc(doc.project, doc.file)), dirty: false });
    setConflict(undefined);
  });

  // Autosave shortly after typing stops, and warn if the tab closes first.
  useEffect(() => {
    if (!doc?.dirty || connection !== 'online' || conflict) return;
    const timer = setTimeout(() => void save(doc).catch(report), 800);
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => { clearTimeout(timer); removeEventListener('beforeunload', warn); };
  }, [doc, connection, save, report, conflict]);

  const hidden = (...shown: Tab[]) => ({ 'data-hidden': !shown.includes(tab) });
  const columns = { '--left': `${left}px`, '--right': `${right}px` } as CSSProperties;

  return (
    <div
      className="flex h-full flex-col"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        // A ROM dropped anywhere is decompiled.
        const f = e.dataTransfer.files[0];
        if (e.defaultPrevented || !f) return;
        e.preventDefault();
        if (/\.(nes|sfc|smc|gba|gbc|gb)$/i.test(f.name)) decompileRom(f);
      }}
    >
      <Header
        system={system} health={health} connection={connection} advanced={advanced}
        canBuild={!!project && !busy} download={built?.artifacts[0] ? `/builds/${built.jobId}/${encodeURIComponent(built.artifacts[0].name)}` : rom?.url}
        onSystem={switchSystem} onAdvanced={setAdvanced} onBuild={build} onServer={server} onAi={() => setAi(true)}
      />
      {missing && (
        <div role="alert" className="flex flex-wrap items-center gap-3 border-b border-line bg-raised px-3 py-2 text-warn">
          {PLATFORMS[system].label} tools are not installed. Run <code>setup.bat -{SETUP_FLAG[tool]}</code> or
          <button className="btn text-ink" disabled={busy} onClick={install}>Install now</button>
        </div>
      )}
      {connection !== 'online' && connection !== 'offline' && (
        <div role="alert" className="border-b border-line bg-raised px-3 py-2">
          {connection === 'restarting' ? 'Restarting the server. This page reconnects on its own.' : 'The server is stopped. Double-click start.bat to run it again; this page reconnects on its own.'}
        </div>
      )}
      {connection === 'offline' && health && (
        <div role="alert" className="border-b border-line bg-raised px-3 py-2 text-bad">Lost contact with the server. Trying to reconnect…</div>
      )}

      {conflict && (
        <div role="alert" className="flex flex-wrap items-center gap-2 border-b border-line bg-raised px-3 py-2">
          <span className="text-bad">{doc?.file} changed on disk while you had unsaved edits.</span>
          <button className="btn px-2 py-0.5" onClick={() => resolveConflict(false)}>Load the disk version</button>
          <button className="btn px-2 py-0.5" onClick={() => resolveConflict(true)}>Keep mine</button>
        </div>
      )}

      {ai && (
        <Suspense fallback={null}>
          <AiPanel
            system={system} project={project?.name} onClose={() => setAi(false)}
            onCreated={safe(async (name: string) => {
              const created = (await refreshProjects()).find((p) => p.name === name);
              if (created) await openProject(created);
            })}
          />
        </Suspense>
      )}

      {classic && <MatchChip system={classic} romName={romName} onLoad={(entries) => { importCheats(entries); setLower('Cheats'); setTab('Cheats'); }} />}

      <main className="workspace flex-1" style={columns}>
        <div className="flex min-h-0 flex-col" {...hidden('Files', 'Decompile')}>
          <div className={`min-h-0 flex-1 ${tab === 'Decompile' ? 'max-lg:hidden' : ''}`}>
            <Files
              projects={projects} project={project} system={system} files={files} current={doc?.file ?? ''}
              onProject={safe(async (name: string) => { const p = projects.find((x) => x.name === name); if (p) await openProject(p); })}
              onNewProject={safe(() => newProject(system))}
              onOpen={safe(async (f: string) => { if (project) await openFile(project.name, f); })}
              {...fileActions}
            />
          </div>
          {handheld && (
            <div className={`border-t border-line bg-panel pt-2 ${tab === 'Decompile' ? 'max-lg:hidden' : ''}`}>
              <ToolchainSelect label="New project language" value={newChain} installed={!!health?.toolchains.gbdk} onChange={setNewChain} />
              {advanced && project && !romdevProject && <ToolchainSelect label="This project" value={projectChain} installed={!!health?.toolchains.gbdk} onChange={changeChain} />}
            </div>
          )}
          <div className={tab === 'Files' ? 'max-lg:hidden' : ''}>
            {classic ? <Decompile busy={busy} onRom={decompileRom} /> : classicOnly('ROM import', system)}
          </div>
        </div>
        <Splitter axis="x" label="Resize file list" value={left} min={160} max={420} onChange={setLeft} />

        <div className="panel" {...hidden('Code')}>
          <div className="panel-title">
            <span className="truncate normal-case">{doc ? `${doc.file}${doc.dirty ? ' • unsaved' : ''}` : 'Editor'}</span>
            <span className="ml-auto"><TooltipToggle on={tooltips} onChange={setTooltips} /></span>
            {advanced && project && classic && (
              <span role="group" aria-label="Right pane" className="flex normal-case">
                {([['Assembly', false], ['Pseudocode', true]] as const).map(([name, on]) => (
                  <button key={name} className={`btn px-2 py-0.5 text-xs ${pseudo === on ? 'border-accent text-accent' : ''}`} aria-pressed={pseudo === on} onClick={() => setPseudo(on)}>{name}</button>
                ))}
              </span>
            )}
            {advanced && project && !pseudoOn && (
              <select
                className="field py-0.5 normal-case" aria-label="Compare with file" value={compare?.file ?? ''}
                onChange={safe(async (e: React.ChangeEvent<HTMLSelectElement>) => {
                  const file = e.target.value;
                  setCompare(file ? { file, text: decode(await readFile(project.name, file)) } : null);
                })}
              >
                <option value="">No side-by-side</option>
                {files.filter((f) => !isBinary(f.name)).map((f) => <option key={f.name} value={f.name}>Compare: {f.name}</option>)}
              </select>
            )}
          </div>
          {doc ? (
            <div className="flex min-h-0 flex-1 max-md:flex-col">
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <Editor
                  key={`${doc.project}/${doc.file}`} file={doc.file} text={doc.text} system={system} goto={goto}
                  onChange={(text) => setDoc((d) => (d && d.text !== text ? { ...d, text, dirty: true } : d))}
                  onSave={() => void save(doc).catch(report)} onBuild={() => build(true)}
                  cpu={cpu} tooltips={tooltips}
                  onInspect={(found) => helper.current?.inspect(found)}
                  onDetails={(found) => helper.current?.show(found)}
                  onToggleTooltips={() => setTooltips(!tooltips)}
                  onToggleHelper={() => helper.current?.toggle()}
                  onWord={advanced && pseudoOn ? (word) => setPicked({ word }) : undefined}
                />
              </div>
              {advanced && pseudoOn && project && classic && (
                <div className="flex min-h-0 min-w-0 flex-1 flex-col border-line md:border-l">
                  <Pseudocode project={project.name} system={project.system} selection={picked} />
                </div>
              )}
              {advanced && !pseudoOn && compare && (
                <div className="flex min-h-0 min-w-0 flex-1 flex-col border-line md:border-l">
                  <Editor key={compare.file} file={compare.file} text={compare.text} system={system} readOnly />
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-muted">
              <p>Start with a working {PLATFORMS[system].label} game{classic ? ', or drop a ROM to take it apart.' : '.'}</p>
              <button className="btn btn-primary" disabled={connection !== 'online'} onClick={safe(() => newProject(system))}>Create a starter project</button>
            </div>
          )}
          <OpcodePanel
            ref={helper} system={system} cpu={cpu} assembly={!doc || /\.(s|asm|inc)$/i.test(doc.file)}
            tooltips={tooltips} onTooltips={setTooltips} height={helpHeight} onHeight={setHelpHeight} open={helpOpen} onOpen={setHelpOpen}
          />
          {advanced && launcher?.allowed && <LauncherPath key={system} system={system} launcher={launcher} onSaved={setLauncher} />}
          {advanced && (
            <FlagInputs toolchain={toolchainFor(system, projectChain)} asFlags={asFlags} ldFlags={ldFlags} onAsFlags={setAsFlags} onLdFlags={setLdFlags} />
          )}
        </div>
        <Splitter axis="x" label="Resize emulator column" value={right} min={300} max={800} direction={-1} onChange={setRight} />

        <div className="flex min-h-0 min-w-0 flex-col" {...hidden('Play', 'Logs', 'Cheats')}>
          <div className={`min-h-0 flex-1 ${tab === 'Logs' || tab === 'Cheats' ? 'max-lg:hidden' : ''}`}>
            <Emulator rom={rom} run={run} onPlay={play} onStop={() => setRun(0)} built={built} launcher={launcher} onOpen={openLocal} />
          </div>
          <Splitter axis="y" label="Resize log and inspector" value={bottom} min={120} max={600} direction={-1} onChange={setBottom} />
          <div className={`flex min-h-0 flex-col lg:h-[var(--bottom)] ${tab === 'Play' ? 'max-lg:hidden' : 'max-lg:flex-1'}`} style={{ '--bottom': `${bottom}px` } as CSSProperties}>
            <div role="tablist" className="flex border-b border-line bg-panel">
              {(['Log', 'Inspector', 'Cheats'] as const).map((t) => (
                <button key={t} role="tab" aria-selected={lower === t} className="tab" onClick={() => setLower(t)}>{t}</button>
              ))}
            </div>
            <div className="min-h-0 flex-1">
              {lower === 'Log' ? <ConsolePanel lines={lines} status={status} onJump={jump} />
                : !classic ? classicOnly(lower === 'Inspector' ? 'The inspector (disassembly, tiles, memory)' : 'Cheats', system)
                : lower === 'Inspector' ? <Inspector header={header} binary={binary} stats={stats} format={format} advanced={advanced} jump={jumpTo} />
                : (
                  <Suspense fallback={<p role="status" className="p-3 text-muted">Loading cheats…</p>}>
                  <Cheats
                    system={classic} project={project?.name} romKey={romName} romName={romName} advanced={advanced}
                    onJump={(region, offset) => { setJumpTo({ region, offset }); setLower('Inspector'); setTab('Logs'); }}
                  />
                  </Suspense>
                )}
            </div>
          </div>
        </div>
      </main>

      <nav className="grid grid-cols-6 border-t border-line bg-panel lg:hidden" aria-label="Views">
        {TABS.map(([name, Icon]) => (
          <button key={name} aria-current={tab === name ? 'page' : undefined} className={`flex flex-col items-center gap-0.5 py-2 text-xs ${tab === name ? 'text-accent' : 'text-muted'}`} onClick={() => { setTab(name); if (name === 'Logs') setLower('Log'); if (name === 'Cheats') setLower('Cheats'); }}>
            <Icon size={18} />{name}
          </button>
        ))}
      </nav>
    </div>
  );
}
