import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { checkFlags, toolchainFor, type FlagProblem, type Toolchain } from '../shared/argv';
import { callTool } from './romdev/manager';
import { BUILDS, requireTool, ROM_EXT, run, safeJoin, TOOLS, type Log, type System } from './common';
import { buildNative, isNative } from './native';
import { PLATFORMS } from '../shared/platforms';

export type SourceFile = { name: string; content: string; base64?: boolean };
export type CompileRequest = {
  system: System;
  files?: SourceFile[];
  projectDir?: string;
  asFlags?: string[];
  ldFlags?: string[];
};
export type Region = { region: string; used: number; size: number };
export type Artifact = { name: string; size: number; sha256: string };
export type CompileResult = {
  ok: boolean; jobId: string; rom?: string; size?: number; stats: Region[];
  artifacts?: Artifact[];
  /** File in the job folder to play in the browser; absent for export-only targets. */
  preview?: string;
};

export class FlagError extends Error {
  constructor(readonly flags: (FlagProblem & { field: 'asFlags' | 'ldFlags' })[]) {
    super(flags.map((f) => `Flag not allowed: ${f.flag} (${f.reason})`).join('; '));
  }
}

/** Extra flags go straight into argv (no shell), and only if every one is on the toolchain's allowlist. */
function safeFlags(chain: Toolchain, asFlags: unknown = [], ldFlags: unknown = []) {
  const list = (v: unknown) => {
    if (!Array.isArray(v) || v.some((f) => typeof f !== 'string')) throw new Error('Flags must be a list of strings');
    return v as string[];
  };
  const out = { asFlags: list(asFlags), ldFlags: list(ldFlags) };
  const bad = [
    ...checkFlags(chain, 'compile', out.asFlags).map((p) => ({ ...p, field: 'asFlags' as const })),
    ...checkFlags(chain, 'link', out.ldFlags).map((p) => ({ ...p, field: 'ldFlags' as const })),
  ];
  if (bad.length) throw new FlagError(bad);
  return out;
}

function newJob(): { id: string; dir: string } {
  mkdirSync(BUILDS, { recursive: true });
  // shortcut: keeps the 30 newest jobs; make configurable if anyone needs build history.
  // Only job folders are pruned: other things (the decompile cache) also live in builds/.
  const old = readdirSync(BUILDS)
    .filter((n) => /^[0-9a-z]{7,10}-[0-9a-f]{8}$/.test(n))
    .map((n) => ({ n, t: statSync(join(BUILDS, n)).mtimeMs }))
    .sort((a, b) => b.t - a.t)
    .slice(29);
  for (const { n } of old) rmSync(join(BUILDS, n), { recursive: true, force: true });
  const id = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
  const dir = join(BUILDS, id);
  mkdirSync(dir);
  return { id, dir };
}

const usesRomdev = (dir: string) => {
  try { return JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')).toolchain === 'romdev'; } catch { return false; }
};

/** AI projects start from romdev examples, which only romdev's own toolchains build. */
async function compileRomdev(system: System, id: string, dir: string, log: Log): Promise<CompileResult> {
  const rom = `game.${ROM_EXT[system]}`;
  const path = join(dir, rom);
  rmSync(path, { force: true }); // the project may hold an older build
  const out = await callTool('build', { output: 'rom', platform: system, path: dir.replaceAll('\\', '/'), outputPath: path.replaceAll('\\', '/') });
  for (const line of out.text.split('\n')) if (line.trim()) log(line);
  const ok = out.ok && existsSync(path);
  return { ok, jobId: id, stats: [], ...(ok && { rom, size: statSync(path).size }) };
}

export async function compile(req: CompileRequest, log: Log): Promise<CompileResult> {
  const { system } = req;
  const { id, dir } = newJob();

  if (req.projectDir) cpSync(req.projectDir, dir, { recursive: true });
  if (req.projectDir && usesRomdev(dir)) return compileRomdev(system, id, dir, log);
  for (const f of req.files ?? []) {
    const path = safeJoin(dir, f.name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, f.base64 ? Buffer.from(f.content, 'base64') : f.content);
  }

  // The decompiler's pseudocode is for reading, never for building.
  const names = readdirSync(dir).filter((n) => n !== 'pseudocode.c').sort();
  // A disassembled project sets nofix so the rebuild keeps the original header bytes.
  const meta = existsSync(join(dir, 'project.json')) ? JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')) : {};
  // project.json may list the files to assemble, so that included files are not assembled twice.
  const listed: string[] | undefined = meta.sources;
  const ext = (...e: string[]) => {
    const match = (n: string) => e.includes(n.slice(n.lastIndexOf('.') + 1).toLowerCase());
    const chosen = listed?.filter(match);
    return chosen?.length ? chosen.map((n) => (safeJoin(dir, n), n)) : names.filter(match);
  };
  // GB/GBC: project.json decides; without it, C sources and no .asm mean GBDK.
  const handheld = system === 'gb' || system === 'gbc';
  const chain = toolchainFor(system, meta.toolchain ?? (handheld && ext('c').length && !ext('asm').length ? 'gbdk' : undefined));
  const { asFlags, ldFlags } = safeFlags(chain, req.asFlags, req.ldFlags);
  const tools = requireTool(chain === 'gbdk' ? 'gbdk' : (PLATFORMS[system].tool as keyof typeof TOOLS));
  const rom = `game.${ROM_EXT[system]}`;
  const exe = (n: string) => join(tools.dir, n);
  const step = async (argv: string[], env?: Record<string, string>) => (await run(argv, dir, log, 120_000, env)) === 0;
  const fail = (): CompileResult => ({ ok: false, jobId: id, stats: [] });
  const need = (list: string[], what: string) => {
    if (!list.length) throw new Error(`No ${what} file in the project`);
    return list;
  };
  let stats: Region[] = [];
  let outputs = [rom];

  if (isNative(system)) {
    const sources = need(ext('c', 'cpp', 's'), '.c, .cpp or .s source');
    const script = system === 'vb' ? need(ext('ld'), 'linker .ld')[0] : undefined;
    const built = await buildNative(system, { dir, sources, script, asFlags, ldFlags, step });
    if (!built) return fail();
    outputs = built;
  } else if (system === 'nes' || system === 'snes') {
    const sources = need(ext('s', 'asm'), '.s source');
    const cfg = need(ext('cfg'), 'linker .cfg')[0];
    const cpu = system === 'snes' ? ['--cpu', '65816'] : [];
    const objects: string[] = [];
    for (const src of sources) {
      const obj = `${src}.o`;
      if (!(await step([exe('ca65.exe'), ...cpu, ...asFlags, '-o', obj, src]))) return fail();
      objects.push(obj);
    }
    if (!(await step([exe('ld65.exe'), '-C', cfg, '-m', 'map.txt', ...ldFlags, '-o', rom, ...objects]))) return fail();
    stats = ld65Stats(readFileSync(join(dir, cfg), 'utf8'), readFileSync(join(dir, 'map.txt'), 'utf8'));
  } else if (chain === 'gbdk') {
    const sources = [...need(ext('c'), '.c source'), ...ext('s')];
    const port = system === 'pocket' ? ['-msm83:ap'] : system === 'megaduck' ? ['-msm83:duck'] : [];
    const colour = system === 'gbc' ? ['-Wm-yC'] : [];
    const lcc = (flags: string[], out: string) => step([exe('lcc.exe'), ...flags, '-Wm-ynWEBTENDO', ...asFlags, ...ldFlags, '-o', out, ...sources]);
    if (!(await lcc([...port, ...colour], rom))) return fail();
    // No browser core runs these two ports' registers, so preview the same source built for Game Boy.
    if (port.length && !(await lcc([], 'game.gb'))) return fail();
  } else if (handheld) {
    const sources = names.includes('game.asm') ? ['game.asm'] : need(ext('asm'), '.asm source');
    const objects: string[] = [];
    for (const src of sources) {
      const obj = `${src}.o`;
      if (!(await step([exe('rgbasm.exe'), ...asFlags, '-o', obj, src]))) return fail();
      objects.push(obj);
    }
    if (!(await step([exe('rgblink.exe'), '-m', 'map.txt', ...ldFlags, '-o', rom, ...objects]))) return fail();
    if (!meta.nofix) {
      const colour = system === 'gbc' ? ['-C'] : [];
      if (!(await step([exe('rgbfix.exe'), '-v', '-p', '0xFF', '-t', 'WEBTENDO', ...colour, rom]))) return fail();
    }
    stats = rgbStats(readFileSync(join(dir, 'map.txt'), 'utf8'));
  } else if (system === 'gba') {
    const sources = need(ext('c', 's'), '.c or .s source');
    const script = need(ext('ld'), 'linker .ld')[0];
    const gcc = exe('arm-none-eabi-gcc.exe');
    const usage: string[] = [];
    const code = await run(
      [
        gcc, '-mcpu=arm7tdmi', '-mthumb', '-mthumb-interwork', '-O2', '-Wall', '-ffreestanding',
        '-fno-tree-loop-distribute-patterns', '-nostdlib', ...asFlags, '-T', script,
        '-Wl,--print-memory-usage', '-Wl,--no-warn-rwx-segments', ...ldFlags, '-o', 'game.elf', ...sources, '-lgcc',
      ],
      dir,
      (l, s) => (usage.push(l), log(l, s)),
    );
    if (code !== 0) return fail();
    if (!(await step([exe('arm-none-eabi-objcopy.exe'), '-O', 'binary', 'game.elf', rom]))) return fail();
    stats = gccStats(usage);
  }

  const path = join(dir, rom);
  if (!meta.nofix && (system === 'snes' || system === 'gba')) {
    const data = readFileSync(path);
    if (system === 'snes') fixSnesChecksum(data);
    else fixGbaHeader(data);
    writeFileSync(path, data);
  }
  const artifacts = outputs.map((name) => {
    const data = readFileSync(join(dir, name));
    return { name, size: data.length, sha256: new Bun.CryptoHasher('sha256').update(data).digest('hex') };
  });
  const preview = system === 'megaduck' || system === 'pocket' ? 'game.gb' : PLATFORMS[system].core ? rom : undefined;
  return { ok: true, jobId: id, rom, size: statSync(path).size, stats, artifacts, preview };
}

export function fixSnesChecksum(rom: Buffer) {
  const base = rom.length > 0xffc0 && (rom[0xffd5] & 0x21) === 0x21 ? 0xffdc : 0x7fdc;
  if (rom.length < base + 4) return;
  rom.writeUInt16LE(0xffff, base);
  rom.writeUInt16LE(0, base + 2);
  let sum = 0;
  for (const b of rom) sum = (sum + b) & 0xffff;
  rom.writeUInt16LE(sum ^ 0xffff, base);
  rom.writeUInt16LE(sum, base + 2);
}

export const gbaChecksum = (rom: Uint8Array) => (-rom.subarray(0xa0, 0xbd).reduce((a, b) => a + b, 0) - 0x19) & 0xff;

function fixGbaHeader(rom: Buffer) {
  if (rom.length > 0xbd) rom[0xbd] = gbaChecksum(rom);
}

function ld65Stats(cfg: string, map: string): Region[] {
  const memory = cfg.match(/MEMORY\s*\{([^}]*)\}/i)?.[1] ?? '';
  const segments = cfg.match(/SEGMENTS\s*\{([^}]*)\}/i)?.[1] ?? '';
  const sizes = new Map<string, number>();
  for (const m of segments.matchAll(/(\w+)\s*:[^;]*?load\s*=\s*(\w+)/gi)) sizes.set(m[1], 0);
  for (const m of map.matchAll(/^(\w+)\s+[0-9A-F]{6}\s+[0-9A-F]{6}\s+([0-9A-F]{6})/gm))
    if (sizes.has(m[1])) sizes.set(m[1], parseInt(m[2], 16));
  return [...memory.matchAll(/(\w+)\s*:[^;]*?size\s*=\s*(\$?[0-9A-Fa-f]+)/gi)].map(([, region, size]) => ({
    region,
    size: size.startsWith('$') ? parseInt(size.slice(1), 16) : parseInt(size, 10),
    used: [...segments.matchAll(/(\w+)\s*:[^;]*?load\s*=\s*(\w+)/gi)]
      .filter((s) => s[2] === region)
      .reduce((a, s) => a + (sizes.get(s[1]) ?? 0), 0),
  }));
}

function rgbStats(map: string): Region[] {
  return [...map.matchAll(/^\s+(\w+):\s+(\d+) bytes? used \/ (\d+) free/gm)].map(([, region, used, free]) => ({
    region,
    used: +used,
    size: +used + +free,
  }));
}

function gccStats(lines: string[]): Region[] {
  const unit: Record<string, number> = { B: 1, KB: 1024, MB: 1024 * 1024 };
  return lines.flatMap((l) => {
    const m = l.match(/^\s*(\w+):\s+(\d+)\s*([KM]?B)\s+(\d+)\s*([KM]?B)/);
    return m ? [{ region: m[1], used: +m[2] * unit[m[3]], size: +m[4] * unit[m[5]] }] : [];
  });
}
