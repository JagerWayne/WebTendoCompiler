// Version checks for romdev and the local toolchains, and the in-app romdev update.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BUILDS, ROOT, TOOLS, type Log } from './common';
import { installRomdev } from './romdev/install';
import { installedVersion } from './romdev/manager';
import { ROMDEV_DIR, ROMDEV_VERSION, type UpdateCheck } from './romdev/types';

const REGISTRY = 'https://registry.npmjs.org/romdevtools/latest';
const RELEASES = 'https://api.github.com/repos/monteslu/romdev/releases/latest';
const CHANGELOG = 'https://github.com/monteslu/romdev/blob/main/packages/romdevtools/CHANGELOG.md';
const CACHE = join(BUILDS, 'update-cache.json');
const MAX_AGE = 6 * 3600_000;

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
  let saved: { latestVersion: string; checkedAt: string } | null = null;
  try {
    const c = JSON.parse(readFileSync(cache, 'utf8'));
    if (SEMVER.test(c.latestVersion) && !Number.isNaN(Date.parse(c.checkedAt))) saved = c;
  } catch { /* no cache yet */ }

  let { latestVersion: latest, checkedAt } = saved ?? { latestVersion: null as string | null, checkedAt: new Date().toISOString() };
  let offline = false;
  const age = saved ? Date.now() - Date.parse(saved.checkedAt) : Infinity;
  if (force || !(age >= 0 && age < MAX_AGE)) {
    const found = await latestVersion(get);
    if (found) {
      latest = found;
      checkedAt = new Date().toISOString();
      mkdirSync(dirname(cache), { recursive: true });
      writeFileSync(cache, JSON.stringify({ latestVersion: latest, checkedAt }));
    } else offline = true; // keeps the last known answer, with its own date
  }

  // Installed versions are always read fresh, so the badge is right straight after an update.
  const current = installedVersion(dir) ?? null;
  return {
    currentVersion: current,
    latestVersion: latest,
    updateAvailable: !!current && !!latest && newer(latest, current),
    checkedAt,
    changelogUrl: CHANGELOG,
    ...(offline && { offline }),
    components: components(current),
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
