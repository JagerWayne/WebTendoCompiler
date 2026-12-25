// Version checks for romdev and the local toolchains, and the in-app romdev update.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { BUILDS, ROOT, TOOLS, type Log } from './common';
import { installRomdev } from './romdev/install';
import { installedVersion } from './romdev/manager';
import { ROMDEV_DIR, ROMDEV_VERSION, type ToolchainStatus, type UpdateCheck } from './romdev/types';

const REGISTRY = 'https://registry.npmjs.org/romdevtools/latest';
const RELEASES = 'https://api.github.com/repos/monteslu/romdev/releases/latest';
const CHANGELOG = 'https://github.com/monteslu/romdev/blob/main/packages/romdevtools/CHANGELOG.md';
const GBDK_RELEASES = 'https://api.github.com/repos/gbdk-2020/gbdk-2020/releases/latest';
const LIBDRAGON_TRUNK = 'https://api.github.com/repos/DragonMinded/libdragon/commits/trunk';
const DEVKITPRO_DB = 'https://pkg.devkitpro.org/packages/windows/x86_64/dkp-windows.db';
const CACHE = join(BUILDS, 'update-cache.json');
const MAX_AGE = 6 * 3600_000;

// Toolchain name -> the pacman package whose installed folder and database entry give its version.
const DEVKIT = { devkitARM: 'devkitarm-gcc', devkitPPC: 'devkitppc-gcc', devkitA64: 'devkita64-gcc' } as const;
const TOOLCHAIN_NAMES = ['GBDK-2020', 'libdragon', ...Object.keys(DEVKIT)];
const DEVKITPRO_LOCAL = join(ROOT, 'toolchain', 'devkitpro', 'msys64', 'var', 'lib', 'pacman', 'local');
const LIBDRAGON_COMMIT = join(ROOT, 'toolchain', 'n64', 'libdragon-commit.txt');
const GBDK_CHANGELOG = join(ROOT, 'toolchain', 'gb', 'gbdk', 'ChangeLog');

type Get = (url: string, init?: RequestInit) => Promise<Response>;

const SEMVER = /(\d+)\.(\d+)\.(\d+)$/;
export function newer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.match(SEMVER)!.slice(1).map(Number));
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}

async function latestVersion(get: Get): Promise<string | null> {
  for (const [url, field] of [[REGISTRY, 'version'], [RELEASES, 'tag_name']]) {
    try {
      const r = await get(url, { signal: AbortSignal.timeout(4000), headers: { 'user-agent': 'WebTendoCompiler' } });
      const found = r.ok && String(((await r.json()) as Record<string, unknown>)[field] ?? '').match(SEMVER)?.[0];
      if (found) return found;
    } catch { /* offline: try the next source */ }
  }
  return null;
}

/** Package name -> version, from a pacman database: a gzipped tar with one `desc` file per package. */
export function parsePacmanDb(gz: Uint8Array): Record<string, string> {
  const tar = gunzipSync(gz);
  const text = (from: number, len: number) => Buffer.from(tar.subarray(from, from + len)).toString('latin1').replace(/\0[\s\S]*$/, '');
  const out: Record<string, string> = {};
  for (let p = 0; p + 512 <= tar.length; ) {
    const size = parseInt(text(p + 124, 12).trim() || '0', 8);
    if (text(p, 100).endsWith('/desc')) {
      const body = text(p + 512, size);
      const name = body.match(/%NAME%\n(.+)/)?.[1]?.trim();
      const version = body.match(/%VERSION%\n(.+)/)?.[1]?.trim();
      if (name && version) out[name] = version;
    }
    p += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

async function fetchWith(get: Get, url: string, read: (r: Response) => Promise<unknown>): Promise<unknown> {
  try {
    const r = await get(url, { signal: AbortSignal.timeout(4000), headers: { 'user-agent': 'WebTendoCompiler' } });
    return r.ok ? await read(r) : undefined;
  } catch {
    return undefined; // offline or refused: that toolchain reports no latest version
  }
}

/** Latest version of each toolchain that answered. Each source is fetched alone, so one failure leaves the rest. */
export async function latestToolchains(get: Get): Promise<Record<string, string>> {
  const [gbdk, commit, db] = await Promise.all([
    fetchWith(get, GBDK_RELEASES, async (r) => ((await r.json()) as { tag_name?: string }).tag_name),
    fetchWith(get, LIBDRAGON_TRUNK, async (r) => ((await r.json()) as { sha?: string }).sha),
    fetchWith(get, DEVKITPRO_DB, async (r) => parsePacmanDb(new Uint8Array(await r.arrayBuffer()))),
  ]);
  const out: Record<string, string> = {};
  const tag = typeof gbdk === 'string' ? gbdk.match(SEMVER)?.[0] : undefined;
  if (tag) out['GBDK-2020'] = tag;
  if (typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit)) out.libdragon = commit;
  for (const [name, pkg] of Object.entries(DEVKIT)) {
    const version = (db as Record<string, string> | undefined)?.[pkg];
    if (version) out[name] = version;
  }
  return out;
}

/** Installed versions of the same toolchains. Null when not installed or not readable. */
function localVersions(): Record<string, string | null> {
  const read = (path: string) => { try { return readFileSync(path, 'utf8'); } catch { return null; } };
  let pacman: string[] = [];
  try { pacman = readdirSync(DEVKITPRO_LOCAL); } catch { /* devkitPro not installed */ }
  // Folders are named <package>-<version>, for example devkitarm-gcc-14.2.0-1.
  const pkgVersion = (pkg: string) => pacman.find((d) => d.startsWith(pkg + '-') && /^\d/.test(d.slice(pkg.length + 1)))?.slice(pkg.length + 1) ?? null;
  const commit = read(LIBDRAGON_COMMIT)?.trim() ?? '';
  return {
    'GBDK-2020': read(GBDK_CHANGELOG)?.slice(0, 200).match(/gbdk-(\d+\.\d+\.\d+)/)?.[1] ?? null,
    libdragon: /^[0-9a-f]{40}$/.test(commit) ? commit : null,
    ...Object.fromEntries(Object.entries(DEVKIT).map(([name, pkg]) => [name, pkgVersion(pkg)])),
  };
}

function probe(exe: string, arg: string): string | null {
  if (!existsSync(exe)) return null;
  try {
    const r = Bun.spawnSync([exe, arg], { timeout: 5000 });
    return r.stdout.toString().match(/\d+\.\d+(\.\d+)?/)?.[0] ?? null;
  } catch {
    return null;
  }
}

let tools: UpdateCheck['components'] | undefined;
/** Asking the executables takes a moment and they do not change while the server runs. */
function components(current: string | null): UpdateCheck['components'] {
  tools ??= [
    { name: 'bun', version: Bun.version },
    { name: 'EmulatorJS', version: emulatorVersion() },
    { name: 'RGBDS', version: probe(TOOLS.gb.marker, '--version') },
    { name: 'Arm GNU GCC', version: probe(TOOLS.gba.marker, '-dumpfullversion') },
    { name: 'Cutter/Rizin', version: probe(join(TOOLS.decompiler.dir, 'rizin.exe'), '-v') },
  ];
  return [{ name: 'romdevtools', version: current }, ...tools];
}

function emulatorVersion(): string | null {
  try {
    return JSON.parse(readFileSync(join(ROOT, 'runtime', 'emulatorjs', 'version.json'), 'utf8')).version;
  } catch {
    return null;
  }
}

export async function checkUpdates({ force = false, get = fetch as Get, dir = ROMDEV_DIR, cache = CACHE } = {}): Promise<UpdateCheck> {
  let saved: { latestVersion: string; checkedAt: string; tools?: Record<string, string> } | null = null;
  try {
    const c = JSON.parse(readFileSync(cache, 'utf8'));
    if (SEMVER.test(c.latestVersion) && !Number.isNaN(Date.parse(c.checkedAt))) saved = c;
  } catch { /* no cache yet */ }

  let { latestVersion: latest, checkedAt } = saved ?? { latestVersion: null as string | null, checkedAt: new Date().toISOString() };
  let latestTools: Record<string, string> = saved?.tools ?? {};
  let offline = false;
  const age = saved ? Date.now() - Date.parse(saved.checkedAt) : Infinity;
  if (force || !(age >= 0 && age < MAX_AGE)) {
    const [found, more] = await Promise.all([latestVersion(get), latestToolchains(get)]);
    latestTools = { ...latestTools, ...more };
    if (found) {
      latest = found;
      checkedAt = new Date().toISOString();
      mkdirSync(dirname(cache), { recursive: true });
      writeFileSync(cache, JSON.stringify({ latestVersion: latest, checkedAt, tools: latestTools }));
    } else offline = true; // keeps the last known answer, with its own date
  }

  // Installed versions are always read fresh, so the badge is right straight after an update.
  const current = installedVersion(dir) ?? null;
  const local = localVersions();
  const toolchains: ToolchainStatus[] = TOOLCHAIN_NAMES.map((name) => {
    const installed = local[name] ?? null;
    const latestOf = latestTools[name] ?? null;
    return { name, installed, latest: latestOf, updateAvailable: !!installed && !!latestOf && installed !== latestOf };
  });
  return {
    currentVersion: current,
    latestVersion: latest,
    updateAvailable: !!current && !!latest && newer(latest, current),
    checkedAt,
    changelogUrl: CHANGELOG,
    ...(offline && { offline }),
    components: components(current),
    toolchains,
  };
}

/** Installs the latest version over an older one, or the verified one when nothing is installed. */
export async function updateRomdev(log: Log, { get = fetch as Get, dir = ROMDEV_DIR, cache = CACHE, install = installRomdev } = {}): Promise<string> {
  const check = await checkUpdates({ force: true, get, dir, cache });
  const current = check.currentVersion;
  if (!current) return install(ROMDEV_VERSION, log, dir);
  if (check.offline || !check.latestVersion) throw new Error('Cannot reach the package registry. Check your connection.');
  if (!check.updateAvailable) {
    log(`romdevtools ${current} is already the latest version`);
    return current;
  }
  return install(check.latestVersion, log, dir);
}

let updating = false;

/** GET /api/updates/check and POST /api/updates/romdev. Auth is the server's. */
export async function updatesApi(req: Request, url: URL, action: string): Promise<Response | null> {
  if (req.method === 'GET' && action === 'check')
    return Response.json(await checkUpdates({ force: url.searchParams.get('force') === '1' }));
  if (req.method !== 'POST' || action !== 'romdev') return null;
  if (updating) return Response.json({ error: 'An update is already running' }, { status: 409 });
  updating = true;
  const body = new ReadableStream({
    async start(controller) {
      const send = (o: object) => {
        try { controller.enqueue(JSON.stringify(o) + '\n'); } catch { /* client went away; the update carries on */ }
      };
      try {
        send({ type: 'done', version: await updateRomdev((line, s = 'out') => send({ type: 'log', stream: s, line })) });
      } catch (e) {
        send({ type: 'error', message: (e as Error).message });
      } finally {
        updating = false;
        try { controller.close(); } catch { /* already closed */ }
      }
    },
  });
  return new Response(body.pipeThrough(new TextEncoderStream()), { headers: { 'content-type': 'application/x-ndjson' } });
}
