// Installs or updates romdevtools inside toolchain/romdev, keeping only what the supported consoles need.
// CLI (used by setup.ps1 -Romdev): bun backend/romdev/install.ts [--force]
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Log } from '../common';
import { installedVersion, kill, romdevEnv, spawnRomdev, whileStopped } from './manager';
import { ROMDEV_DIR, ROMDEV_VERSION } from './types';

// Cores and toolchains for consoles the proxy refuses. N64 keeps its core and MIPS toolchain.
// PS1 shares the MIPS toolchain but its core (beetle-psx-hw) is pruned and the proxy refuses it.
export const PRUNE = [
  'core-beetle-psx-hw', 'core-bluemsx', 'core-fake08', 'core-gametank', 'core-geargrafx', 'core-gpgx',
  'core-handy', 'core-prosystem', 'core-s32core', 'core-vice', 'platform-atari2600',
  'platform-sync32', 'toolchain-m68k-gcc', 'toolchain-decomp-gcc', 'xgm2',
  'rabbitizer', 'spimdisasm', 'pycparser',
].map((p) => `romdev-${p}`);

/** What an update replaces. home/ (romdev's own data) is left in place. */
const SWAPPED = ['node_modules', 'package.json', 'bun.lock', 'installed.json'];

export function prune(dir: string) {
  for (const name of PRUNE) rmSync(join(dir, 'node_modules', name), { recursive: true, force: true });
  // romdevtools imports the Genesis toolchain at startup, so something must answer to the name.
  const stub = join(dir, 'node_modules', 'romdev-toolchain-m68k-gcc');
  mkdirSync(stub, { recursive: true });
  writeFileSync(join(stub, 'package.json'), '{ "name": "romdev-toolchain-m68k-gcc", "version": "0.0.0-stub", "type": "module", "main": "index.js" }\n');
  writeFileSync(join(stub, 'index.js'), "export const finalizeGenesisRom = () => { throw new Error('Genesis is not supported by WebTendoCompiler'); };\n");

  // Upstream finds the GL cores' .wasm folder by "/" only, so on Windows N64 looks in the current directory.
  const loader = join(dir, 'node_modules', 'romdev-core-host', 'coreLoader.js');
  if (existsSync(loader))
    writeFileSync(loader, readFileSync(loader, 'utf8').replace('wasmPath.lastIndexOf("/") + 1', 'Math.max(wasmPath.lastIndexOf("/"), wasmPath.lastIndexOf("\\\\")) + 1'));
}

async function bunInstall(dir: string, log: Log) {
  const env = romdevEnv(dir);
  env.BUN_INSTALL_CACHE_DIR = join(dir, 'cache');
  // --ignore-scripts: no package code runs during install.
  const proc = Bun.spawn([process.execPath, 'install', '--ignore-scripts'], { cwd: dir, env, stdout: 'pipe', stderr: 'pipe' });
  const pipe = async (s: ReadableStream<Uint8Array>) => {
    const dec = new TextDecoder();
    for await (const chunk of s) for (const l of dec.decode(chunk).split(/\r?\n/)) if (l.trim()) log(l.trim());
  };
  await Promise.all([pipe(proc.stdout), pipe(proc.stderr)]);
  if ((await proc.exited) !== 0) throw new Error('Download failed (are you online?)');
  await addGraphics(dir, log);
}

// native-gles fetches its Windows binary from a package script, which we don't run. N64 rendering needs it.
// SHA-256 of gles.node-v<version>-win32-x64.tar.gz on github.com/monteslu/native-gles.
const GLES: Record<string, string> = {
  '0.6.1': '4ea3f2ca2a37319333a38a9b82bfe52aaaf0f1e823d0ea96ac45b802d3597694',
  '0.7.4': '00558a667ea276a5eb954a173d6fb299140e8840c6b4465453dffd2685f1540a',
};

/** Puts gles.node and its ANGLE DLLs into every installed native-gles. A failure only warns: 2D consoles don't need them. */
export async function addGraphics(dir: string, log: Log, get: (url: string) => Promise<Response> = fetch) {
  if (process.platform !== 'win32' || process.arch !== 'x64') return;
  const modules = join(dir, 'node_modules');
  for (const pattern of ['native-gles/package.json', '*/node_modules/native-gles/package.json']) {
    for (const found of new Bun.Glob(pattern).scanSync({ cwd: modules })) {
      const pkg = join(modules, dirname(found));
      try {
        const { version } = await Bun.file(join(modules, found)).json();
        if (!GLES[version]) throw new Error(`no checksum for native-gles ${version}`);
        const r = await get(`https://github.com/monteslu/native-gles/releases/download/v${version}/gles.node-v${version}-win32-x64.tar.gz`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const bytes = new Uint8Array(await r.arrayBuffer());
        if (new Bun.CryptoHasher('sha256').update(bytes).digest('hex') !== GLES[version]) throw new Error('checksum mismatch');
        const dist = join(pkg, 'dist');
        const archive = join(pkg, 'gles.tar.gz');
        await Bun.write(archive, bytes);
        rmSync(dist, { recursive: true, force: true });
        mkdirSync(dist);
        // Windows' own tar: a Git or MSYS tar earlier on PATH misreads drive letters.
        const tar = Bun.spawnSync([join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), '-xzf', archive, '-C', dist]);
        rmSync(archive, { force: true });
        if (tar.exitCode !== 0) throw new Error('could not unpack');
        log(`Added graphics files for native-gles ${version}`);
      } catch (e) {
        log(`N64 will build but not run: ${(e as Error).message}`, 'err');
      }
    }
  }
}

const freePort = () => {
  const s = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
  const { port } = s;
  s.stop(true);
  return port!;
};

async function healthCheck(dir: string, version: string) {
  if (installedVersion(dir) !== version) throw new Error(`Expected romdevtools ${version}, found ${installedVersion(dir)}`);
  await kill(await spawnRomdev(dir, freePort()));
}

// Windows can hold a handle for a moment after a process exits.
async function move(from: string, to: string) {
  for (let i = 0; ; i++) {
    try {
      return renameSync(from, to);
    } catch (e) {
      if (i === 10) throw e;
      await Bun.sleep(300);
    }
  }
}

// The DS plugin is normally fetched on first use, but romdev runs offline here. romdev checks its SHA-512.
export async function addDs(dir: string, log: Log) {
  const plugins = join(dir, 'node_modules', 'romdevtools', 'src', 'plugins');
  if (!existsSync(join(plugins, 'install.js'))) return;
  const env = romdevEnv(dir);
  delete env.ROMDEV_PLUGIN_OFFLINE;
  const script = "const { ensureInstalled } = await import('./install.js'); const { pluginFor } = await import('./catalog.js'); await ensureInstalled(pluginFor('nds'));";
  const proc = Bun.spawn([process.execPath, '-e', script], { cwd: plugins, env, stdout: 'ignore', stderr: 'pipe' });
  const error = await new Response(proc.stderr).text();
  if ((await proc.exited) === 0) log('DS plugin is ready');
  else log(`DS is not available in romdev: ${error.split('\n').find((l) => /error/i.test(l))?.trim() ?? 'download failed'}`, 'err');
}

/** The download and health steps can be replaced by the self-check. */
export type InstallSteps = { fetch?: typeof bunInstall; health?: typeof healthCheck };

/** Builds the new version beside `dir` and swaps it in only once it starts. The old one survives any failure. */
export async function installRomdev(version: string, log: Log, dir = ROMDEV_DIR, steps: InstallSteps = {}): Promise<string> {
  // The version ends up in package.json and may come from the network.
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Not a version number: ${version}`);
  const { fetch = bunInstall, health = healthCheck } = steps;
  const staging = `${dir}.staging`;
  const previous = `${dir}.previous`;
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    writeFileSync(join(staging, 'package.json'), JSON.stringify({ private: true, dependencies: { romdevtools: version } }, null, 2) + '\n');
    log(`Downloading romdevtools ${version}`);
    await fetch(staging, log);
    log('Removing other consoles');
    prune(staging);
    log('Checking that it starts');
    await health(staging, version);
    // `pruned` lets a later CLI run notice when the prune list changed (for example, N64 packages added back).
    writeFileSync(join(staging, 'installed.json'), JSON.stringify({ version, pruned: PRUNE }) + '\n');

    const swap = async () => {
      mkdirSync(dir, { recursive: true });
      rmSync(previous, { recursive: true, force: true });
      mkdirSync(previous, { recursive: true });
      const saved: string[] = [];
      const placed: string[] = [];
      try {
        for (const name of SWAPPED) {
          if (existsSync(join(dir, name))) {
            await move(join(dir, name), join(previous, name));
            saved.push(name);
          }
          if (existsSync(join(staging, name))) {
            await move(join(staging, name), join(dir, name));
            placed.push(name);
          }
        }
        await health(dir, version);
      } catch (e) {
        log('Restoring the previous version', 'err');
        for (const name of placed) rmSync(join(dir, name), { recursive: true, force: true });
        for (const name of saved) await move(join(previous, name), join(dir, name));
        throw e;
      }
    };
    await (dir === ROMDEV_DIR ? whileStopped(swap) : swap());
    await addDs(dir, log); // into home/, which updates keep
    log(`romdevtools ${version} is ready`);
    return version;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const marker = await Bun.file(join(ROMDEV_DIR, 'installed.json')).json().catch(() => null);
  const sameLayout = JSON.stringify(marker?.pruned) === JSON.stringify(PRUNE);
  if (!process.argv.includes('--force') && marker?.version && installedVersion() === marker.version && sameLayout) {
    console.log(`[skip] romdev ${marker.version} already installed`);
    await addDs(ROMDEV_DIR, (line) => console.log(`  ${line}`));
  } else {
    await installRomdev(ROMDEV_VERSION, (line) => console.log(`  ${line}`));
  }
}
