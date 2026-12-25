import { existsSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

export const ROOT = resolve(import.meta.dir, '..');
export const PROJECTS = join(ROOT, 'projects');
export const BUILDS = join(ROOT, 'builds');

export { CLASSIC, isClassic, ROM_EXT, SYSTEMS, type ClassicSystem, type System } from '../shared/platforms';
import type { System } from '../shared/platforms';

export type Log = (line: string, stream?: 'out' | 'err' | 'cmd') => void;

const tool = (...p: string[]) => join(ROOT, 'toolchain', ...p);
/** devkitPro lives in the portable MSYS2 under toolchain\devkitpro. */
export const DEVKITPRO = tool('devkitpro', 'msys64', 'opt', 'devkitpro');
const dkp = (dir: string, lib: string, flag: string) => ({
  dir: join(DEVKITPRO, dir, 'bin'),
  marker: join(DEVKITPRO, ...lib.split('/')),
  flag,
});

export const TOOLS = {
  n64: { dir: tool('n64', 'bin'), marker: tool('n64', 'mips64-elf', 'lib', 'libdragon.a'), flag: '-N64' },
  vb: { dir: tool('vb', 'bin'), marker: tool('vb', 'bin', 'v810-gcc.exe'), flag: '-VB' },
  nds: dkp('devkitARM', 'libnds/lib/libnds9.a', '-NDS'),
  '3ds': dkp('devkitARM', 'libctru/lib/libctru.a', '-3DS'),
  gc: dkp('devkitPPC', 'libogc/lib/cube/libogc.a', '-GC'),
  wii: dkp('devkitPPC', 'libogc/lib/wii/libogc.a', '-Wii'),
  wiiu: dkp('devkitPPC', 'wut/lib/libwut.a', '-WiiU'),
  switch: dkp('devkitA64', 'libnx/lib/libnx.a', '-Switch'),
  nes: { dir: tool('nes', 'bin'), marker: tool('nes', 'bin', 'ca65.exe'), flag: '-NES' },
  snes: { dir: tool('snes', 'bin'), marker: tool('snes', 'bin', 'ca65.exe'), flag: '-SNES' },
  gb: { dir: tool('gb', 'rgbds'), marker: tool('gb', 'rgbds', 'rgbasm.exe'), flag: '-GB' },
  gbc: { dir: tool('gb', 'rgbds'), marker: tool('gb', 'rgbds', 'rgbasm.exe'), flag: '-GB' },
  gbdk: { dir: tool('gb', 'gbdk', 'bin'), marker: tool('gb', 'gbdk', 'bin', 'lcc.exe'), flag: '-GBDK' },
  gba: { dir: tool('gba', 'bin'), marker: tool('gba', 'bin', 'arm-none-eabi-gcc.exe'), flag: '-GBA' },
  decompiler: {
    dir: tool('decompiler'),
    marker: tool('decompiler', 'lib', 'rizin', 'plugins', 'core_ghidra.dll'),
    flag: '-Decompiler',
  },
} as const;

export const installed = () =>
  Object.fromEntries(Object.entries(TOOLS).map(([k, v]) => [k, existsSync(v.marker)])) as Record<keyof typeof TOOLS, boolean>;

export function requireTool(name: keyof typeof TOOLS) {
  const t = TOOLS[name];
  if (!existsSync(t.marker)) throw new Error(`The ${name.toUpperCase()} toolchain is not installed. Run: setup.bat ${t.flag}`);
  return t;
}

/** Resolves a user-supplied relative path inside base, or throws. */
export function safeJoin(base: string, rel: string): string {
  const parts = rel.split(/[\\/]/);
  if (!rel || parts.some((p) => !/^[\w][\w .\-()+]*$/.test(p) || p.endsWith('.') || p.endsWith(' ')))
    throw new Error(`Invalid file name: ${rel}`);
  const full = resolve(base, ...parts);
  if (!full.startsWith(resolve(base) + sep)) throw new Error(`Path escapes the sandbox: ${rel}`);
  return full;
}

export const killTree = (pid: number) => Bun.spawnSync(['taskkill', '/pid', String(pid), '/t', '/f']);

/** Runs a tool with no shell, streams lines, kills the process tree on timeout. Returns the exit code. */
export async function run(argv: string[], cwd: string, log: Log, timeoutMs = 60_000, env: Record<string, string> = {}): Promise<number> {
  log([argv[0].split(/[\\/]/).pop(), ...argv.slice(1)].join(' ').replaceAll(ROOT, '.'), 'cmd');
  const win = process.env.SystemRoot ?? 'C:\\Windows';
  const proc = Bun.spawn(argv, {
    cwd,
    stdout: 'pipe',
    stderr: 'pipe',
    env: { SystemRoot: win, PATH: `${resolve(argv[0], '..')};${win}\\System32`, TEMP: cwd, TMP: cwd, ...env },
  });
  let timedOut = false;
  const timer = setTimeout(() => ((timedOut = true), killTree(proc.pid)), timeoutMs);
  const pump = async (s: ReadableStream<Uint8Array>, kind: 'out' | 'err') => {
    let rest = '';
    const dec = new TextDecoder();
    for await (const chunk of s) {
      const lines = (rest + dec.decode(chunk, { stream: true })).split(/\r?\n/);
      rest = lines.pop()!;
      for (const l of lines) log(l, kind);
    }
    if (rest) log(rest, kind);
  };
  await Promise.all([pump(proc.stdout, 'out'), pump(proc.stderr, 'err')]);
  const code = await proc.exited;
  clearTimeout(timer);
  if (timedOut) throw new Error(`Timed out after ${timeoutMs / 1000}s`);
  return code;
}
