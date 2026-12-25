// Opens a finished build in an emulator installed on this PC. Loopback clients only: the socket
// address decides (server.ts passes isLocal), never a header. LAN clients see {allowed:false}.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { BUILDS, ROOT, safeJoin, SYSTEMS, type System } from './common';
import { PLATFORMS } from '../shared/platforms';

export type Emulators = Partial<Record<System, string>>;
const CONFIG = join(ROOT, 'runtime', 'launcher.json'); // runtime/ is gitignored
const JOB = /^[0-9a-z]{7,10}-[0-9a-f]{8}$/; // the shape compile.ts gives each build folder

const json = (body: unknown, status = 200) => Response.json(body, { status });
const fail = (error: string, status = 400) => json({ error }, status);
const isFile = (p: string) => existsSync(p) && statSync(p).isFile();

/** Emulators setup.bat puts in toolchain/emulators. A path set in the app wins. */
function bundled(): Emulators {
  const exe = (...p: string[]) => join(ROOT, 'toolchain', 'emulators', ...p);
  const ares = exe('ares', 'ares.exe');
  const all: Emulators = { nes: ares, snes: ares, gb: ares, gbc: ares, n64: ares, nds: exe('melonds', 'melonDS.exe') };
  return Object.fromEntries(Object.entries(all).filter(([, p]) => isFile(p!))) as Emulators;
}

export function readEmulators(file = CONFIG): Emulators {
  const defaults = file === CONFIG ? bundled() : {};
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    return { ...defaults, ...Object.fromEntries(Object.entries(data).filter(([s, p]) => SYSTEMS.includes(s as System) && typeof p === 'string')) };
  } catch {
    return defaults;
  }
}

/** An existing emulator .exe given as a drive-letter path: no UNC, no \\?\, no relative or ".." parts. */
export function exePath(v: unknown): string {
  if (typeof v !== 'string' || !/^[a-z]:[\\/][^:*?"<>|\x00-\x1f]*\.exe$/i.test(v) || /(^|[\\/])\.\.?([\\/]|$)/.test(v))
    throw new Error('Choose an emulator .exe on this computer');
  if (!isFile(v)) throw new Error('That emulator file does not exist');
  return v;
}

/** A build file under builds/<jobId>, with an extension that system really outputs. */
export function artifact(jobId: unknown, name: unknown, system: System): string {
  if (typeof jobId !== 'string' || !JOB.test(jobId)) throw new Error('Invalid build id');
  if (typeof name !== 'string') throw new Error('Invalid file name');
  const path = safeJoin(join(BUILDS, jobId), name);
  const ext = extname(name).slice(1).toLowerCase();
  if (!PLATFORMS[system].outputExtensions.includes(ext)) throw new Error(`${name} is not a ${PLATFORMS[system].label} build`);
  if (!isFile(path)) throw new Error('That build file does not exist');
  return path;
}

/** Starts the emulator with an argv array (no shell) and resolves once the process has started. */
export function spawnEmulator(exe: string, file: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, [file], { cwd: dirname(exe), detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

export async function launcherApi(
  req: Request,
  url: URL,
  action: string | undefined,
  isLocal: boolean,
  opts: { file?: string; launch?: (exe: string, file: string) => Promise<void> } = {},
): Promise<Response | null> {
  const file = opts.file ?? CONFIG;
  const m = req.method;
  if (!action && m === 'GET') return json({ allowed: isLocal, emulators: isLocal ? readEmulators(file) : {} });
  const known = (!action && m === 'PUT') || (action === 'open' && m === 'POST');
  if (!known) return null;
  if (!isLocal) return fail('The emulator launcher works only on the computer running the server', 403);

  const body = (await req.json().catch(() => ({}))) as { system?: unknown; path?: unknown; jobId?: unknown; name?: unknown };
  if (!SYSTEMS.includes(body.system as System)) return fail('Unknown system');
  const system = body.system as System;

  if (!action) {
    let exe: string;
    try { exe = exePath(body.path); } catch (e) { return fail((e as Error).message); }
    let all = {}; // only the user's own choices are saved, not the bundled defaults
    try { all = JSON.parse(readFileSync(file, 'utf8')); } catch { /* first save */ }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ ...all, [system]: exe }, null, 2));
    return json({ allowed: true, emulators: readEmulators(file) });
  }

  const emulator = readEmulators(file)[system];
  if (!emulator) return fail(`Set the ${PLATFORMS[system].label} emulator first`);
  try {
    const exe = exePath(emulator);
    const path = artifact(body.jobId, body.name, system);
    await (opts.launch ?? spawnEmulator)(exe, path);
  } catch (e) {
    return fail((e as Error).message, 400);
  }
  return json({ ok: true });
}
