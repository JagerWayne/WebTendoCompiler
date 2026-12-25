// Runs the bundled romdev MCP server as a child process. Everything it writes stays under <dir>/home.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { killTree } from '../common';
import { ROMDEV_DIR, ROMDEV_PORT, type RomdevStatus } from './types';

const HOST = '127.0.0.1';
const url = (port: number, path: string) => `http://${HOST}:${port}${path}`;

export function installedVersion(dir = ROMDEV_DIR): string | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, 'node_modules', 'romdevtools', 'package.json'), 'utf8')).version;
  } catch {
    return undefined;
  }
}

/** The environment romdev runs in: our HOST/PORT never reach it, and every home-like folder is local. */
export function romdevEnv(dir: string): Record<string, string> {
  const home = join(dir, 'home');
  const tmp = join(home, 'tmp');
  mkdirSync(tmp, { recursive: true });
  const env: Record<string, string> = {};
  // Windows variable names are case-insensitive.
  for (const [k, v] of Object.entries(process.env))
    if (v !== undefined && !/^(HOST|PORT|ROMDEV_.*)$/i.test(k)) env[k] = v;
  return Object.assign(env, {
    USERPROFILE: home,
    HOME: home,
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
    TEMP: tmp,
    TMP: tmp,
    XDG_CONFIG_HOME: join(home, '.config'),
    CODEX_HOME: join(home, '.codex'),
    ROMDEV_PLUGIN_DIR: join(home, 'plugins'),
    ROMDEV_DECOMP_HOME: join(home, 'decomp'),
    ROMDEV_DECOMP_TOOLS: join(home, 'tools'),
    ROMDEV_SKILL_PATH: join(home, 'skills', 'romdev', 'SKILL.md'),
    ROMDEV_PLUGIN_OFFLINE: '1',
  });
}

async function health(port: number): Promise<{ version?: string } | null> {
  try {
    const r = await fetch(url(port, '/healthz'), { signal: AbortSignal.timeout(2000) });
    return r.ok ? ((await r.json()) as { version?: string }) : null;
  } catch {
    return null;
  }
}

async function portTaken(port: number) {
  try {
    (await Bun.connect({ hostname: HOST, port, socket: { data() {} } })).end();
    return true;
  } catch {
    return false;
  }
}

type Child = ReturnType<typeof Bun.spawn>;
const alive = (c: Child) => c.exitCode === null && c.signalCode === null;

/** Starts the server in `dir` and waits until it answers. Also the installer's health check. */
export async function spawnRomdev(dir: string, port: number): Promise<Child> {
  const script = join(dir, 'node_modules', 'romdevtools', 'src', 'mcp', 'server.js');
  if (!existsSync(script)) throw new Error('romdev is not installed. Run: setup.bat -Romdev');
  if (await portTaken(port))
    throw new Error(`Port ${port} is already used by another program. Close it, or set ROMDEV_PORT to a free port.`);
  const env = romdevEnv(dir);
  const log = Bun.file(join(dir, 'home', 'server.log'));
  await Bun.write(log, '');
  const proc = Bun.spawn([process.execPath, script, '--host', HOST, '--port', String(port)], {
    cwd: dir,
    env,
    stdin: 'ignore',
    stdout: log,
    stderr: Bun.file(join(dir, 'home', 'server.err.log')),
  });
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline && alive(proc)) {
    // The child must still be alive, so a server that grabbed the port first is not taken for ours.
    if ((await health(port)) && alive(proc)) return proc;
    await Bun.sleep(250);
  }
  if (alive(proc)) await kill(proc);
  const errors = await Bun.file(join(dir, 'home', 'server.err.log')).text().catch(() => '');
  const why = errors.split('\n').find((l) => /error|cannot|in use/i.test(l))?.trim();
  throw new Error(`romdev did not start${why ? `: ${why}` : ''}`);
}

/** Kills the whole tree: romdev re-executes itself, so the server is a grandchild. */
export async function kill(proc: Child) {
  if (alive(proc)) killTree(proc.pid);
  await proc.exited;
}

let child: Child | null = null;
let port = ROMDEV_PORT;
/** Where our romdev listens; differs from ROMDEV_PORT when something else holds that one. */
export const currentPort = () => port;

/** An explicit ROMDEV_PORT is honoured as is; otherwise take the first free port from the default up. */
async function choosePort(): Promise<number> {
  if (process.env.ROMDEV_PORT) return ROMDEV_PORT;
  for (let p = ROMDEV_PORT; p < ROMDEV_PORT + 20; p++) if (!(await portTaken(p))) return p;
  return ROMDEV_PORT;
}
let starting: Promise<void> | null = null;
let held = false;
let lastError: string | undefined;
let session: string | null = null;

process.on('exit', () => {
  if (child && alive(child)) killTree(child.pid);
});
// Without these, Ctrl+C ends the process without running 'exit' handlers.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => process.exit(0));

export async function status(): Promise<RomdevStatus> {
  const version = installedVersion();
  const running = !!child && alive(child) && !!(await health(port));
  let error = running ? undefined : lastError;
  if (!running && !error && !starting && process.env.ROMDEV_PORT && (await portTaken(port)))
    error = `Port ${port} is used by another program.`;
  return { installed: !!version, ...(version && { version }), running, port: port, ...(error && { error }) };
}

export async function start(): Promise<RomdevStatus> {
  if (held) return { ...(await status()), error: 'romdev is being updated' };
  starting ??= (async () => {
    if (child && alive(child)) return;
    try {
      session = null;
      port = await choosePort();
      child = await spawnRomdev(ROMDEV_DIR, port);
      lastError = undefined;
    } catch (e) {
      child = null;
      lastError = (e as Error).message;
    }
  })().finally(() => (starting = null));
  await starting;
  return status();
}

export async function stop(): Promise<RomdevStatus> {
  await starting;
  if (child) await kill(child);
  child = null;
  session = null;
  lastError = undefined;
  // Windows releases the socket a moment after the process is gone.
  for (let i = 0; i < 20 && (await health(port)); i++) await Bun.sleep(100);
  return status();
}

export async function restart(): Promise<RomdevStatus> {
  await stop();
  return start();
}

/** Runs `work` with the server stopped and unstartable, then brings it back if it had been running. */
export async function whileStopped<T>(work: () => Promise<T>): Promise<T> {
  const wasRunning = !!child && alive(child);
  held = true;
  try {
    await stop();
    return await work();
  } finally {
    held = false;
    if (wasRunning) await start();
  }
}

type Rpc = { result?: { content?: { type: string; text?: string }[]; isError?: boolean }; error?: { message: string } };

async function rpc(method: string, params: object, id?: number): Promise<{ status: number; body: Rpc }> {
  const r = await fetch(url(port, '/mcp'), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(session && { 'mcp-session-id': session }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', ...(id !== undefined && { id }), method, params }),
    signal: AbortSignal.timeout(10 * 60_000),
  });
  session ??= r.headers.get('mcp-session-id');
  const text = await r.text();
  const data = text.startsWith('{') ? text : text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).pop();
  return { status: r.status, body: data ? (JSON.parse(data) as Rpc) : {} };
}

/** One MCP tool call, starting the server if needed. Not filtered: callers choose the arguments. */
export async function callTool(name: string, args: object): Promise<{ ok: boolean; text: string }> {
  try {
    const state = await start();
    if (!state.running) return { ok: false, text: state.error ?? 'romdev is not running' };
    for (let attempt = 0; ; attempt++) {
      if (!session) {
        await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'webtendo', version: '1' } }, 1);
        await rpc('notifications/initialized', {});
      }
      const { status: code, body } = await rpc('tools/call', { name, arguments: args }, 2);
      // Sessions expire after 30 idle minutes; open a new one once.
      if ((code === 404 || code === 400) && attempt === 0) {
        session = null;
        continue;
      }
      const text = body.result?.content?.filter((c) => c.type === 'text').map((c) => c.text).join('\n') ?? '';
      if (body.error || code >= 400) return { ok: false, text: body.error?.message ?? `romdev answered HTTP ${code}` };
      return { ok: !body.result?.isError, text };
    }
  } catch (e) {
    return { ok: false, text: (e as Error).message };
  }
}

/** GET /api/romdev/status and POST /api/romdev/{start,stop,restart}. Auth is the server's. */
export async function romdevApi(req: Request, _url: URL, action: string): Promise<Response | null> {
  if (req.method === 'GET' && action === 'status') return Response.json(await status());
  const run = req.method === 'POST' && { start, stop, restart }[action as 'start'];
  return run ? Response.json(await run()) : null;
}
