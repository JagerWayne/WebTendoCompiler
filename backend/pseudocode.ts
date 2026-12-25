// On-demand pseudocode: one function per request through rizin + rz-ghidra, cached on disk.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUILDS, isClassic, PROJECTS, run, safeJoin, TOOLS, type ClassicSystem } from './common';

export type Arch = 'thumb' | 'arm' | '6502';
export type Fn = { address: number; name: string; arch: Arch };

const CACHE = join(BUILDS, 'decompile-cache');
const CACHE_LIMIT = 500;
const PAGE_SIZE = 50;
const TIMEOUT_MS = Number(process.env.WT_DECOMPILE_TIMEOUT ?? 30_000);
const GBA_BASE = 0x08000000;

// rz-ghidra ships no 65816 or SM83 language (its Z80 one decodes Game Boy opcodes wrongly),
// so only NES can join GBA, as experimental.
const ARCHES: Partial<Record<ClassicSystem, Arch[]>> ={ gba: ['thumb', 'arm'], nes: ['6502'] };

const hex = (v: number) => v.toString(16).toUpperCase().padStart(v > 0xffff ? 8 : 4, '0');

function openProject(id: unknown) {
  if (typeof id !== 'string' || /[\\/]/.test(id)) throw new Error('Invalid project name');
  const dir = safeJoin(PROJECTS, id);
  if (!existsSync(join(dir, 'project.json'))) throw new Error('No such project');
  const system: string = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')).system;
  const arches = isClassic(system) ? ARCHES[system] : undefined;
  if (!isClassic(system) || !arches) throw new Error(`Pseudocode is not available for ${String(system).toUpperCase()}: the bundled decompiler has no support for its processor`);
  const file = join(dir, `original.${system}`);
  if (!existsSync(file)) throw new Error('Pseudocode needs the original ROM: import the ROM again to create a disassembled project');
  const rom = new Uint8Array(readFileSync(file));
  return { dir, system, arches, rom };
}

/** The window of CPU addresses that holds code, and the bytes that sit there. */
function image(system: ClassicSystem, rom: Uint8Array): { base: number; end: number; bytes: Uint8Array } {
  if (system === 'gba') return { base: GBA_BASE, end: GBA_BASE + rom.length, bytes: rom };
  const start = 16 + (rom[6] & 4 ? 512 : 0);
  const prg = rom.subarray(start, start + rom[4] * 16384);
  if (prg.length <= 0x8000) return { base: 0x10000 - prg.length, end: 0x10000, bytes: prg };
  // shortcut: bank-switched games show the first bank at $8000 and the last at $C000; add a bank field if needed.
  const bytes = new Uint8Array(0x8000);
  bytes.set(prg.subarray(0, 0x4000));
  bytes.set(prg.subarray(prg.length - 0x4000), 0x4000);
  return { base: 0x8000, end: 0x10000, bytes };
}

function scan(system: ClassicSystem, rom: Uint8Array): Fn[] {
  const found = new Map<number, Arch>();
  const { base, end, bytes } = image(system, rom);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (system === 'gba') {
    found.set(GBA_BASE, 'arm');
    // Thumb "push {..., lr}" prologues, plus odd pointers into the ROM (callbacks and tables).
    for (let o = 0xc0; o + 2 <= bytes.length; o += 2) {
      if (bytes[o + 1] === 0xb5) found.set(base + o, 'thumb');
      if (o % 4 === 0 && o + 4 <= bytes.length) {
        const word = view.getUint32(o, true);
        if (word & 1 && word >= base + 0xc0 && word < end) found.set(word - 1, 'thumb');
      }
    }
  } else {
    for (let o = 0; o + 2 < bytes.length; o++) {
      if (bytes[o] !== 0x20) continue; // JSR
      const target = view.getUint16(o + 1, true);
      if (target >= base) found.set(target, '6502');
    }
    for (let v = bytes.length - 6; v >= 0 && v < bytes.length; v += 2) {
      const target = view.getUint16(v, true);
      if (target >= base) found.set(target, '6502');
    }
  }
  return [...found].sort((a, b) => a[0] - b[0]).map(([address, arch]) => ({ address, arch, name: `sub_${hex(address)}` }));
}

const scanned = new Map<string, Fn[]>();
function functions(dir: string, system: ClassicSystem, rom: Uint8Array): Fn[] {
  const listed = join(dir, 'functions.json');
  if (existsSync(listed)) {
    const list = JSON.parse(readFileSync(listed, 'utf8')) as Fn[];
    if (Array.isArray(list) && list.length) return list;
  }
  const key = Bun.hash(rom).toString(16);
  let list = scanned.get(key);
  if (!list) {
    if (scanned.size > 8) scanned.clear();
    scanned.set(key, (list = scan(system, rom)));
  }
  return list;
}

function parseAddress(value: unknown): number {
  const n = typeof value === 'number' ? value
    : typeof value === 'string' && /^(0x|\$)?[0-9a-f]{1,8}$/i.test(value) ? parseInt(value.replace(/^(0x|\$)/i, ''), 16)
    : NaN;
  if (!Number.isInteger(n) || n < 0) throw new Error('Invalid function address');
  return n;
}

export type PseudocodeResult =
  | { status: 'ok'; code: string; cached: boolean; experimental: boolean; address: number; arch: Arch }
  | { status: 'timeout' | 'missing' | 'failed'; message: string };

function prune() {
  // A rizin killed on timeout can keep its folder locked for a moment: sweep any left behind.
  for (const n of readdirSync(CACHE)) {
    if (!n.startsWith('work-') || Date.now() - statSync(join(CACHE, n)).mtimeMs < 10 * TIMEOUT_MS) continue;
    try { rmSync(join(CACHE, n), { recursive: true, force: true }); } catch { /* next time */ }
  }
  const old = readdirSync(CACHE)
    .filter((n) => n.endsWith('.c'))
    .map((n) => ({ n, t: statSync(join(CACHE, n)).mtimeMs }))
    .sort((a, b) => b.t - a.t)
    .slice(CACHE_LIMIT);
  for (const { n } of old) rmSync(join(CACHE, n), { force: true });
}

async function decompileOne(key: string, system: ClassicSystem, rom: Uint8Array, address: number, arch: Arch): Promise<PseudocodeResult> {
  const done = (code: string, cached: boolean): PseudocodeResult => ({ status: 'ok', code, cached, experimental: arch === '6502', address, arch });
  const file = join(CACHE, `${key}.c`);
  if (existsSync(file)) {
    const now = new Date();
    utimesSync(file, now, now); // LRU: a revisit keeps it alive
    return done(readFileSync(file, 'utf8'), true);
  }
  const tools = TOOLS.decompiler;
  if (!existsSync(tools.marker)) return { status: 'missing', message: `The decompiler is not installed. Run: setup.bat ${tools.flag}` };

  const work = join(CACHE, `work-${crypto.randomUUID()}`);
  mkdirSync(work, { recursive: true });
  try {
    const { base, bytes } = image(system, rom);
    writeFileSync(join(work, 'image.bin'), bytes);
    const cpu = arch === '6502' ? ['-a', '6502', '-b', '8'] : ['-a', 'arm', '-b', arch === 'thumb' ? '16' : '32'];
    const attempt = async (define: string[]) => {
      // Only validated numbers and fixed strings reach this script: rizin can run shell commands.
      writeFileSync(join(work, 'one.rz'), [
        `e ghidra.sleighhome=${join(tools.dir, 'lib', 'rizin', 'plugins', 'rz_ghidra_sleigh')}`,
        'e analysis.in=io.map',
        ...(arch === 'thumb' ? [`ahb 16 @ ${address}`] : []),
        ...define,
        `pdg @ ${address}`,
      ].join('\n') + '\n');
      const out: string[] = [];
      await run(
        [join(tools.dir, 'rizin.exe'), '-q', '-e', 'scr.color=0', ...cpu, '-m', `0x${base.toString(16)}`, '-i', 'one.rz', 'image.bin'],
        work,
        (l, s) => s === 'out' && !/^\S+: .*\(Made by /.test(l) && out.push(l),
        TIMEOUT_MS,
      );
      return out;
    };
    let lines = await attempt([`af @ ${address}`]);
    // rizin's `af` refuses some real entry points (a 6502 reset handler): declare those by hand.
    if (!lines.some((l) => l.includes('{'))) lines = await attempt([`af+ sub_${hex(address)} ${address}`, `afb+ ${address} ${address} 2`]);
    if (!lines.some((l) => l.includes('{'))) return { status: 'failed', message: 'The decompiler produced no output for this address. It may be data rather than code.' };
    const code = lines.join('\n').trim() + '\n';
    writeFileSync(file, code);
    prune();
    return done(code, false);
  } catch (e) {
    const message = (e as Error).message;
    return message.startsWith('Timed out')
      ? { status: 'timeout', message: `${message}. This function is too large or is not really code.` }
      : { status: 'failed', message };
  } finally {
    try { rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* prune() sweeps it later */ }
  }
}

const running = new Map<string, Promise<PseudocodeResult>>();

export async function decompileFunction(projectId: unknown, rawAddress: unknown, arch: unknown): Promise<PseudocodeResult> {
  const { system, arches, rom } = openProject(projectId);
  if (!arches.includes(arch as Arch)) throw new Error(`arch must be one of: ${arches.join(', ')}`);
  const kind = arch as Arch;
  let address = parseAddress(rawAddress);
  if (kind === 'thumb') address -= address & 1; // function pointers carry the Thumb bit
  if (kind === 'arm' && address & 3) throw new Error('ARM addresses must be a multiple of 4');
  const { base, end } = image(system, rom);
  if (address < base || address >= end) throw new Error(`Address is outside the ROM (0x${hex(base)} to 0x${hex(end - 1)})`);

  mkdirSync(CACHE, { recursive: true });
  const key = `${new Bun.CryptoHasher('sha256').update(rom).digest('hex').slice(0, 24)}-${kind}-${address.toString(16)}`;
  let job = running.get(key);
  if (!job) {
    job = decompileOne(key, system, rom, address, kind).finally(() => running.delete(key));
    running.set(key, job);
  }
  return job;
}

export function listFunctions(projectId: unknown, page: number, q: string) {
  const { dir, system, rom } = openProject(projectId);
  const needle = q.trim().toLowerCase().replace(/^(0x|\$)/, '');
  const all = functions(dir, system, rom);
  const hits = needle ? all.filter((f) => f.name.toLowerCase().includes(needle) || f.address.toString(16).includes(needle)) : all;
  const pages = Math.max(1, Math.ceil(hits.length / PAGE_SIZE));
  const current = Math.min(pages, Math.max(1, Math.trunc(page) || 1));
  return { functions: hits.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE), total: hits.length, page: current, pages, experimental: system !== 'gba' };
}

/** POST /api/decompile/function and GET /api/decompile/functions. Bad input throws. */
export async function pseudocodeApi(req: Request, url: URL, action: string): Promise<Response | null> {
  if (action === 'function' && req.method === 'POST') {
    const body = (await req.json()) as { projectId?: unknown; address?: unknown; arch?: unknown };
    return Response.json(await decompileFunction(body.projectId, body.address, body.arch));
  }
  if (action === 'functions' && req.method === 'GET') {
    const p = url.searchParams;
    return Response.json(listFunctions(p.get('projectId'), Number(p.get('page') ?? 1), p.get('q') ?? ''));
  }
  return null;
}
