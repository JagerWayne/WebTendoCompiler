import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BUILDS, installed, isClassic, PROJECTS, ROOT, safeJoin, SYSTEMS, TOOLS, type Log, type System } from './common';
import { PLATFORMS } from '../shared/platforms';
import { compile, type CompileRequest } from './compile';
import { cheatsApi } from './cheatdb';
import { decompile, parseRom } from './decompile';
import { opencodeApi } from './opencode';
import { mcpProxy } from './romdev/proxy';
import { romdevApi, start as startRomdev } from './romdev/manager';
import { updatesApi } from './updates';
import { createLan, HOSTNAME } from './lan';
import { launcherApi } from './launcher';
import { pseudocodeApi } from './pseudocode';

const PORT = Number(process.env.PORT ?? 4747);
const RESTART_CODE = 75; // start.bat relaunches on this exit code
const MAX_ROM = 64 << 20;
const DIST = join(ROOT, 'frontend', 'dist');
const EJS = join(ROOT, 'runtime', 'emulatorjs');
const started = Date.now();
const active = { compile: 0, decompile: 0, install: 0 };

mkdirSync(PROJECTS, { recursive: true });
mkdirSync(join(ROOT, 'runtime'), { recursive: true });
// Kept across restarts so an open tab stays authorised.
const tokenFile = join(ROOT, 'runtime', 'session-token');
if (!existsSync(tokenFile)) writeFileSync(tokenFile, crypto.randomUUID());
const TOKEN = readFileSync(tokenFile, 'utf8').trim();
const lan = createLan({ port: PORT, token: TOKEN, stateFile: join(ROOT, 'runtime', 'lan-restart.json') });

const json = (body: unknown, status = 200) => Response.json(body, { status });
const fail = (message: string, status = 400) => json({ error: message }, status);

/** Streams {type:'log'} lines followed by one {type:'done'} or {type:'error'} line. */
function stream(kind: keyof typeof active, work: (log: Log) => Promise<object>): Response {
  const body = new ReadableStream({
    async start(controller) {
      const send = (o: object) => {
        try { controller.enqueue(JSON.stringify(o) + '\n'); } catch { /* client went away */ }
      };
      active[kind]++;
      try {
        send({ type: 'done', ...(await work((line, s = 'out') => send({ type: 'log', stream: s, line }))) });
      } catch (e) {
        send({ type: 'error', message: (e as Error).message });
      } finally {
        active[kind]--;
        try { controller.close(); } catch { /* already closed */ }
      }
    },
  });
  return new Response(body.pipeThrough(new TextEncoderStream()), { headers: { 'content-type': 'application/x-ndjson' } });
}

const mtime = (path: string) => String(statSync(path).mtimeMs);

function file(base: string, rel: string, download = false): Response {
  const path = safeJoin(base, rel);
  if (!existsSync(path) || !statSync(path).isFile()) return fail('Not found', 404);
  const headers: Record<string, string> = { 'x-wt-mtime': mtime(path) };
  if (download) headers['content-disposition'] = `attachment; filename="${rel.split('/').pop()}"`;
  return new Response(Bun.file(path), { headers });
}

function listFiles(dir: string, prefix = ''): { name: string; size: number; mtime: number }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const name = prefix + e.name;
    if (e.isDirectory()) return listFiles(join(dir, e.name), name + '/');
    const { size, mtimeMs } = statSync(join(dir, e.name));
    return [{ name, size, mtime: mtimeMs }];
  });
}

const projectDir = (name: string) => {
  if (name.includes('/')) throw new Error('Invalid project name');
  return safeJoin(PROJECTS, name);
};

/** The system a project declares, or undefined when it has none or the name is unknown. */
function projectSystem(id: unknown): System | undefined {
  if (typeof id !== 'string') return undefined;
  try {
    const s = JSON.parse(readFileSync(join(projectDir(id), 'project.json'), 'utf8')).system;
    return SYSTEMS.includes(s) ? s : undefined;
  } catch {
    return undefined;
  }
}

function createProject(name: string, system: System, toolchain?: string): string {
  const dir = projectDir(name);
  if (!SYSTEMS.includes(system)) throw new Error('Unknown system');
  if (existsSync(dir)) throw new Error(`A project named ${name} already exists`);
  // GBDK (C) is the only toolchain for pocket and megaduck; GB and GBC use it when asked. Its starter is the last entry.
  const gbdk = PLATFORMS[system].tool === 'gbdk' || (toolchain === 'gbdk' && (system === 'gb' || system === 'gbc'));
  const template = join(ROOT, 'templates', PLATFORMS[system].starterTemplates.at(gbdk ? -1 : 0)!);
  if (!existsSync(template)) throw new Error(`There is no starter project for ${PLATFORMS[system].label} yet`);
  mkdirSync(dir, { recursive: true });
  for (const f of listFiles(template)) {
    const to = join(dir, f.name);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, readFileSync(join(template, f.name)));
  }
  writeFileSync(join(dir, 'project.json'), JSON.stringify(gbdk ? { system, toolchain: 'gbdk' } : { system }, null, 2));
  return name;
}

function listProjects() {
  return readdirSync(PROJECTS, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => {
      try {
        const meta = JSON.parse(readFileSync(join(PROJECTS, e.name, 'project.json'), 'utf8'));
        return { name: e.name, system: meta.system as System };
      } catch {
        return null;
      }
    })
    .filter((p) => p && SYSTEMS.includes(p.system));
}

async function api(req: Request, url: URL, isLocal: boolean): Promise<Response> {
  const parts = url.pathname.split('/').slice(2).map(decodeURIComponent);
  const [a, b, c] = parts;
  const m = req.method;

  if (a === 'health') return json({ ok: true, authRequired: false, uptime: (Date.now() - started) / 1000, pid: process.pid, toolchains: installed(), active });

  if (a === 'server' && m === 'POST' && (b === 'restart' || b === 'stop')) {
    if (b === 'restart') lan.keepForRestart();
    // Exit after the response has been flushed.
    setTimeout(() => process.exit(b === 'restart' ? RESTART_CODE : 0), 200);
    return json({ ok: true });
  }

  if (a === 'toolchain' && b === 'install' && m === 'POST') {
    const { name } = (await req.json()) as { name: keyof typeof TOOLS };
    if (!TOOLS[name]) return fail('Unknown toolchain');
    if (active.install) return fail('An install is already running', 409);
    return stream('install', async (log) => {
      const proc = Bun.spawn(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(ROOT, 'setup.ps1'), TOOLS[name].flag, '-NoFrontend'], { stdout: 'pipe', stderr: 'pipe' });
      const pipe = async (s: ReadableStream<Uint8Array>) => {
        const dec = new TextDecoder();
        for await (const chunk of s) for (const l of dec.decode(chunk).split(/\r?\n/)) if (l.trim()) log(l);
      };
      await Promise.all([pipe(proc.stdout), pipe(proc.stderr)]);
      if ((await proc.exited) !== 0) throw new Error('Install failed, see the log');
      return { toolchains: installed() };
    });
  }

  if (a === 'projects') {
    if (!b && m === 'GET') return json(listProjects());
    if (!b && m === 'POST') {
      const { name, system, toolchain } = (await req.json()) as { name: string; system: System; toolchain?: string };
      return json({ name: createProject(name, system, toolchain) });
    }
    const dir = projectDir(b);
    if (!existsSync(dir)) return fail('No such project', 404);
    if (!c) {
      if (m === 'DELETE') {
        rmSync(dir, { recursive: true, force: true });
        return json({ ok: true });
      }
      return json(listFiles(dir));
    }
    const rel = url.searchParams.get('path') ?? '';
    if (c === 'file') {
      if (m === 'GET') return file(dir, rel);
      const path = safeJoin(dir, rel);
      if (m === 'PUT') {
        const body = Buffer.from(await req.arrayBuffer());
        // The editor sends the version it loaded, so it never overwrites an outside edit (an AI agent, say).
        const base = req.headers.get('x-wt-base-mtime');
        if (base && existsSync(path) && mtime(path) !== base) return fail('This file changed on disk', 409);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, body);
        return json({ ok: true, mtime: statSync(path).mtimeMs });
      }
      if (m === 'DELETE') {
        rmSync(path, { force: true });
        return json({ ok: true });
      }
    }
  }

  if (a === 'launcher') return (await launcherApi(req, url, b, isLocal)) ?? fail('Not found', 404);

  if (a === 'cheats') {
    const c = url.searchParams.get('console');
    if (c && !isClassic(c)) return fail('Cheats are only available for NES, SNES, GB, GBC and GBA');
    return (await cheatsApi(req, url, b)) ?? fail('Not found', 404);
  }

  if (a === 'mcp' && b === 'romdev') {
    // Starts romdev on first use, and never forwards to some other program holding its port.
    const romdev = await startRomdev();
    return romdev.running ? mcpProxy(req, url) : fail(romdev.error ?? 'romdev is not running', 503);
  }
  if (a === 'romdev') return (await romdevApi(req, url, b)) ?? fail('Not found', 404);
  if (a === 'updates') return (await updatesApi(req, url, b)) ?? fail('Not found', 404);
  if (a === 'opencode') {
    // Opening a program on this PC is not something a paired phone may do.
    if (b === 'launch' && !isLocal) return fail('Launch OpenCode from the computer running the server', 403);
    return (await opencodeApi(req, url, b, PORT)) ?? fail('Not found', 404);
  }

  if (a === 'compile' && m === 'POST') {
    const body = (await req.json()) as CompileRequest & { project?: string };
    if (!SYSTEMS.includes(body.system)) return fail('Unknown system');
    const dir = body.project ? projectDir(body.project) : undefined;
    if (!dir && !body.files?.length) return fail('Send a project name or source files');
    return stream('compile', async (log) => {
      const r = await compile({ ...body, projectDir: dir }, log);
      if (!r.ok) return r;
      let header;
      // parseRom only knows the classic headers; a new system's binary could match one by accident.
      if (isClassic(body.system)) try { header = parseRom(readFileSync(join(BUILDS, r.jobId, r.rom!)), r.rom!); } catch { /* inspector shows none */ }
      return { ...r, header, url: `/builds/${r.jobId}/${r.rom}` };
    });
  }

  if (a === 'decompile' && b) {
    const id = m === 'GET' ? url.searchParams.get('projectId') : (await req.clone().json().catch(() => ({})) as { projectId?: unknown }).projectId;
    const sys = projectSystem(id);
    if (sys && !isClassic(sys)) return fail(`Pseudocode is only for NES, SNES, GB, GBC and GBA, not ${PLATFORMS[sys].label}`);
    return (await pseudocodeApi(req, url, b)) ?? fail('Not found', 404);
  }

  if (a === 'decompile' && m === 'POST') {
    const form = await req.formData();
    const upload = form.get('rom');
    if (!(upload instanceof File)) return fail('Attach a ROM file');
    if (upload.size > MAX_ROM) return fail('ROM is larger than 64 MB');
    // .bin is left to parseRom: a classic ROM can carry that name.
    const ext = upload.name.split('.').pop()!.toLowerCase();
    const other = SYSTEMS.find((s) => !isClassic(s) && ext !== 'bin' && PLATFORMS[s].outputExtensions.includes(ext));
    if (other) return fail(`ROM import is only for NES, SNES, GB, GBC and GBA, not ${PLATFORMS[other].label}`);
    const rom = new Uint8Array(await upload.arrayBuffer());
    return stream('decompile', (log) => decompile(rom, upload.name, log));
  }

  return fail('Not found', 404);
}

const server = Bun.serve({
  hostname: HOSTNAME,
  port: PORT,
  idleTimeout: 255,
  maxRequestBodySize: MAX_ROM + (1 << 20),
  async fetch(req, srv) {
    const url = new URL(req.url);
    try {
      const handled = await lan.handle(srv, req, url);
      if (handled) return handled;
      if (url.pathname.startsWith('/api/')) return await api(req, url, lan.isLocal(srv, req));
      const path = decodeURIComponent(url.pathname).slice(1);
      if (path.startsWith('builds/')) return file(BUILDS, path.slice(7), true);
      if (path.startsWith('emulatorjs/')) return file(EJS, path.slice(11));
      if (path && path !== 'index.html') return file(DIST, path);
      if (!existsSync(join(DIST, 'index.html'))) return fail('Frontend not built. Run setup.bat', 503);
      const html = readFileSync(join(DIST, 'index.html'), 'utf8').replace('__WT_TOKEN__', lan.isLocal(srv, req) ? TOKEN : '');
      return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    } catch (e) {
      return fail((e as Error).message);
    }
  },
});

console.log(`WebTendoCompiler on http://localhost:${server.port}`);
for (const line of lan.banner()) console.log(line);
if (process.argv.includes('--open')) Bun.spawn(['cmd', '/c', 'start', '', `http://localhost:${server.port}`]);
