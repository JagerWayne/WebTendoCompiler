// Installs or updates romdevtools inside toolchain/romdev, keeping only what the five consoles need.
// CLI (used by setup.ps1 -Romdev): bun backend/romdev/install.ts [--force]
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Log } from '../common';
import { installedVersion, kill, romdevEnv, spawnRomdev, whileStopped } from './manager';
import { ROMDEV_DIR, ROMDEV_VERSION } from './types';

// Cores and toolchains for other consoles. Verified against 0.182.0: all five consoles still build.
export const PRUNE = [
  'core-beetle-psx-hw', 'core-bluemsx', 'core-fake08', 'core-gametank', 'core-geargrafx', 'core-gpgx',
  'core-handy', 'core-parallel-n64', 'core-prosystem', 'core-s32core', 'core-vice', 'platform-atari2600',
  'platform-sync32', 'toolchain-m68k-gcc', 'toolchain-mips-gcc', 'toolchain-decomp-gcc', 'xgm2',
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
    writeFileSync(join(staging, 'installed.json'), JSON.stringify({ version }) + '\n');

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
    log(`romdevtools ${version} is ready`);
    return version;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const marker = await Bun.file(join(ROMDEV_DIR, 'installed.json')).json().catch(() => null);
  if (!process.argv.includes('--force') && marker?.version && installedVersion() === marker.version) {
    console.log(`[skip] romdev ${marker.version} already installed`);
  } else {
    await installRomdev(ROMDEV_VERSION, (line) => console.log(`  ${line}`));
  }
}
