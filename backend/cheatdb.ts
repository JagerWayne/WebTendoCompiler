// Libretro cheat database: download into ./cheats/, index, search and read. Also a CLI for setup.ps1:
//   bun backend/cheatdb.ts [--force]
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { parseCheats } from '../shared/cheatFiles';
import { CLASSIC, ROOT, type ClassicSystem } from './common';

const DIR = process.env.WT_CHEATS_DIR ?? join(ROOT, 'cheats');
const SOURCES = [
  'https://buildbot.libretro.com/assets/frontend/cheats.zip',
  'https://github.com/libretro/libretro-database/archive/refs/heads/master.zip',
];
const FOLDERS: Record<string, ClassicSystem> = {
  'Nintendo - Nintendo Entertainment System': 'nes',
  'Nintendo - Super Nintendo Entertainment System': 'snes',
  'Nintendo - Game Boy': 'gb',
  'Nintendo - Game Boy Color': 'gbc',
  'Nintendo - Game Boy Advance': 'gba',
};
const PAGE = 50;
const MAX_CHT = 2 << 20;

export type Game = { console: ClassicSystem; title: string; norm: string; region: string; path: string };
type Index = { updatedAt: string; bytes: number; games: Game[] };
export type Progress = (phase: 'download' | 'extract' | 'index', received: number, total: number) => void;

// ---- names ----
export const normalize = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\.(cht|nes|sfc|smc|gbc|gba|gb|zip)$/, '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ')
    .replace(/\bthe\b/g, ' ').replace(/\s+/g, ' ').trim();

const REGION = /\(([^()]*\b(?:USA|Europe|Japan|World|Asia|Australia|Brazil|Canada|China|France|Germany|Italy|Korea|Netherlands|Spain|Sweden|Taiwan|UK)\b[^()]*)\)/i;

function describe(console: ClassicSystem, file: string): Game {
  const name = file.slice(0, -4);
  const region = name.match(REGION);
  const title = (region ? name.replace(region[0], '') : name).replace(/\s+/g, ' ').trim();
  return { console, title, norm: normalize(name), region: region?.[1] ?? '', path: file };
}

// ---- zip ----
/** Which console and file name a zip entry belongs to; null for anything else, including path tricks. */
export function wanted(entry: string): { console: ClassicSystem; file: string } | null {
  const parts = entry.replace(/^[^/]+\/cht\//, '').split('/');
  if (parts.length !== 2) return null;
  const [folder, file] = parts;
  const console = Object.hasOwn(FOLDERS, folder) ? FOLDERS[folder] : undefined;
  if (!console || !/\.cht$/i.test(file) || file.startsWith('.') || /[\\/:*?"<>|\x00-\x1f]/.test(file)) return null;
  return { console, file };
}

const decodeName = (b: Uint8Array) => {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('latin1').decode(b); }
};

/** Extracts only the wanted entries into dest/<console>/. Own reader: tar.exe cannot read the pack's non-ASCII names. */
export async function extract(zip: string, dest: string, signal?: AbortSignal, onProgress?: Progress): Promise<Index> {
  const file = Bun.file(zip);
  const read = async (from: number, length: number) => Buffer.from(await file.slice(from, from + length).arrayBuffer());
  const tail = await read(Math.max(0, file.size - 65557), 65557);
  const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) throw new Error('The download is not a zip file');
  const count = tail.readUInt16LE(end + 10);
  // shortcut: no zip64 (over 65534 entries or 4 GB); neither source is near that.
  if (count === 0xffff) throw new Error('Zip64 archives are not supported');
  const dir = await read(tail.readUInt32LE(end + 16), tail.readUInt32LE(end + 12));

  const picked: { console: ClassicSystem; file: string; method: number; size: number; offset: number }[] = [];
  for (let p = 0, i = 0; i < count && p + 46 <= dir.length; i++) {
    if (dir.readUInt32LE(p) !== 0x02014b50) throw new Error('The zip file is corrupt');
    const [n, extra, comment] = [dir.readUInt16LE(p + 28), dir.readUInt16LE(p + 30), dir.readUInt16LE(p + 32)];
    const hit = wanted(decodeName(dir.subarray(p + 46, p + 46 + n)));
    if (hit && dir.readUInt32LE(p + 24) <= MAX_CHT)
      picked.push({ ...hit, method: dir.readUInt16LE(p + 10), size: dir.readUInt32LE(p + 20), offset: dir.readUInt32LE(p + 42) });
    p += 46 + n + extra + comment;
  }
  if (!picked.length) throw new Error('The archive has no cheat files for these consoles');

  for (const c of CLASSIC) mkdirSync(join(dest, c), { recursive: true });
  const games: Game[] = [];
  let bytes = 0;
  for (const [i, e] of picked.entries()) {
    signal?.throwIfAborted();
    const head = await read(e.offset, 30);
    const data = await read(e.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), e.size);
    try {
      const out = e.method === 8 ? inflateRawSync(data, { maxOutputLength: MAX_CHT }) : e.method === 0 ? data : null;
      if (!out) continue;
      await Bun.write(join(dest, e.console, e.file), out);
      bytes += out.length;
      games.push(describe(e.console, e.file));
    } catch { /* one bad or over-long entry must not fail the whole pack */ }
    if (i % 100 === 0 || i === picked.length - 1) onProgress?.('extract', i + 1, picked.length);
  }
  games.sort((a, b) => a.title.localeCompare(b.title));
  return { updatedAt: new Date().toISOString(), bytes, games };
}

// ---- install / remove ----
async function download(url: string, to: string, signal?: AbortSignal, onProgress?: Progress) {
  const res = await fetch(url, { signal });
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status})`);
  const total = Number(res.headers.get('content-length') ?? 0);
  const writer = Bun.file(to).writer();
  let received = 0;
  let last = 0;
  try {
    for await (const chunk of res.body) {
      signal?.throwIfAborted();
      writer.write(chunk);
      await writer.flush();
      received += chunk.length;
      if (Date.now() - last > 200) { last = Date.now(); onProgress?.('download', received, total); }
    }
  } finally {
    await writer.end();
  }
  if (total && received !== total) throw new Error('The download was cut short');
  onProgress?.('download', received, total);
}

let busy = false;
let cache: { mtime: number; index: Index } | null = null;

function loadIndex(): Index | null {
  const path = join(DIR, 'index.json');
  if (!existsSync(path)) return null;
  const mtime = statSync(path).mtimeMs;
  if (cache?.mtime !== mtime) {
    try { cache = { mtime, index: JSON.parse(readFileSync(path, 'utf8')) as Index }; } catch { return null; }
  }
  return cache.index;
}

const drop = (path: string) => rmSync(path, { recursive: true, force: true, maxRetries: 3 });

/** Downloads and swaps in a new database. The old one stays in place unless everything succeeds. */
export async function install(force: boolean, signal?: AbortSignal, onProgress?: Progress) {
  if (busy) throw new Error('A cheat download is already running');
  if (!force && loadIndex()) return;
  busy = true;
  const [zip, stage, old] = ['.download.zip', '.staging', '.old'].map((n) => join(DIR, n));
  try {
    mkdirSync(DIR, { recursive: true });
    for (const p of [zip, stage, old]) drop(p);
    let index: Index | undefined;
    for (const [i, url] of SOURCES.entries()) {
      try {
        await download(url, zip, signal, onProgress);
        index = await extract(zip, stage, signal, onProgress);
        break;
      } catch (e) {
        if (signal?.aborted || i === SOURCES.length - 1) throw e;
        drop(stage);
      }
    }
    onProgress?.('index', 0, index!.games.length);
    await Bun.write(join(stage, 'index.json'), JSON.stringify(index));
    mkdirSync(old);
    for (const name of [...CLASSIC, 'index.json']) {
      if (existsSync(join(DIR, name))) renameSync(join(DIR, name), join(old, name));
      renameSync(join(stage, name), join(DIR, name));
    }
    onProgress?.('index', index!.games.length, index!.games.length);
  } finally {
    for (const p of [zip, stage, old]) drop(p);
    busy = false;
  }
}

/** Removes only what install() created. */
export function remove() {
  for (const name of ['index.json', ...CLASSIC, '.download.zip', '.staging', '.old']) drop(join(DIR, name));
  cache = null;
}

// ---- search ----
export function search(games: Game[], q: string, console?: string, region?: string): Game[] {
  const pool = games.filter((g) => (!console || g.console === console) && (!region || g.region.toLowerCase().includes(region.toLowerCase())));
  const want = normalize(q);
  if (!want) return pool;
  const words = want.split(' ');
  const flat = want.replaceAll(' ', '');
  const rank = (g: Game) => {
    if (g.norm === want) return 0;
    if (g.norm.startsWith(want)) return 1;
    if (words.every((w) => g.norm.includes(w))) return 2;
    return g.norm.replaceAll(' ', '').includes(flat) ? 3 : -1;
  };
  let found = pool.map((g) => [rank(g), g] as const).filter(([r]) => r >= 0);
  // Fuzzy fallback for typos and abbreviations: the letters in order.
  if (!found.length && flat.length >= 3) {
    const letters = new RegExp([...flat].join('.*?'));
    found = pool.filter((g) => letters.test(g.norm.replaceAll(' ', ''))).map((g) => [4, g] as const);
  }
  return found.sort((a, b) => a[0] - b[0]).map(([, g]) => g);
}

/** Best guesses for a ROM file name or header title (often upper case, spaceless or cut short). */
export function match(games: Game[], name: string, console?: string): Game[] {
  const want = normalize(name.replaceAll('_', ' '));
  const flat = want.replaceAll(' ', '');
  if (flat.length < 3) return [];
  const words = new Set(want.split(' '));
  const region = (name.match(REGION)?.[1] ?? 'USA').split(',')[0].trim().toLowerCase();
  return games
    .filter((g) => !console || g.console === console)
    .map((g) => {
      const other = g.norm.replaceAll(' ', '');
      const theirs = g.norm.split(' ');
      const shared = theirs.filter((w) => words.has(w)).length;
      const dice = (2 * shared) / (words.size + theirs.length);
      const score = other === flat ? 100 : flat.length >= 6 && other.startsWith(flat) ? 80 : dice >= 0.7 ? dice * 70 : 0;
      return [score && score + (g.region.toLowerCase().includes(region) ? 5 : 0), g] as const;
    })
    .filter(([s]) => s > 0)
    .sort((a, b) => b[0] - a[0] || a[1].title.length - b[1].title.length)
    .slice(0, 8)
    .map(([, g]) => g);
}

// ---- HTTP ----
const json = (body: unknown, status = 200) => Response.json(body, { status });
const fail = (error: string, status = 400) => json({ error }, status);
const publicGame = ({ console, title, region, path }: Game) => ({ console, title, region, path });

function status() {
  const index = loadIndex();
  const counts = Object.fromEntries(CLASSIC.map((s) => [s, 0])) as Record<ClassicSystem, number>;
  for (const g of index?.games ?? []) counts[g.console]++;
  return { installed: !!index, updatedAt: index?.updatedAt, counts, bytes: index?.bytes ?? 0 };
}

function streamDownload(req: Request, force: boolean): Response {
  if (busy) return fail('A cheat download is already running', 409);
  const abort = new AbortController();
  req.signal?.addEventListener('abort', () => abort.abort());
  const body = new ReadableStream<string>({
    start(controller) {
      const send = (o: object) => {
        try { controller.enqueue(JSON.stringify(o) + '\n'); } catch { /* client went away */ }
      };
      // Not awaited, so a cancel from the client is delivered while the work runs.
      void install(force, abort.signal, (phase, received, total) => send({ type: 'progress', phase, received, total }))
        .then(() => send({ type: 'done' }), (e: Error) => send({ type: 'error', message: e.message }))
        .finally(() => { try { controller.close(); } catch { /* already closed */ } });
    },
    cancel: () => abort.abort(),
  });
  return new Response(body.pipeThrough(new TextEncoderStream()), { headers: { 'content-type': 'application/x-ndjson' } });
}

function readCheatFile(console: string, path: string): Response {
  const system = CLASSIC.find((s) => s === console);
  // Only names the index lists, and they must still resolve inside their console folder.
  const game = system && loadIndex()?.games.find((g) => g.console === system && g.path === path);
  if (!system || !game) return fail('No such cheat file', 404);
  const full = resolve(DIR, system, game.path);
  if (!full.startsWith(resolve(DIR, system) + sep) || !existsSync(full)) return fail('No such cheat file', 404);
  if (statSync(full).size > MAX_CHT) return fail('That cheat file is too large');
  try {
    const text = readFileSync(full, 'utf8');
    const entries = parseCheats(text, system);
    // One code can yield several entries, so count the unusable cheats block by block.
    const blocks = Map.groupBy(text.split('\n').filter((l) => /^\s*cheat\d+_/.test(l)), (l) => l.match(/\d+/)![0]);
    const skipped = [...blocks.values()].filter((lines) => !parseCheats(`cheats = 1\n${lines.join('\n')}`, system).length).length;
    return json({ title: game.path.slice(0, -4), entries, skipped });
  } catch (e) {
    return fail(`Could not read this cheat file: ${(e as Error).message}`, 422);
  }
}

/** Handles /api/cheats[/sub]. Returns undefined for routes it does not own. */
export async function cheatsApi(req: Request, url: URL, sub: string | undefined): Promise<Response | undefined> {
  const get = (k: string) => url.searchParams.get(k) ?? '';
  if (req.method === 'DELETE' && !sub) {
    if (busy) return fail('A cheat download is running', 409);
    remove();
    return json({ ok: true });
  }
  if (req.method === 'POST' && sub === 'download') {
    const body = (await req.json().catch(() => ({}))) as { force?: boolean };
    return streamDownload(req, !!body.force);
  }
  if (req.method !== 'GET') return undefined;
  if (sub === 'status') return json(status());
  if (sub === 'search') {
    const found = search(loadIndex()?.games ?? [], get('q'), get('console'), get('region'));
    const from = (Math.max(1, Number(get('page')) || 1) - 1) * PAGE;
    return json({ results: found.slice(from, from + PAGE).map(publicGame), total: found.length });
  }
  if (sub === 'match') return json({ results: match(loadIndex()?.games ?? [], get('name'), get('console')).map(publicGame) });
  if (sub === 'file') return readCheatFile(get('console'), get('path'));
  return undefined;
}

if (import.meta.main) {
  let phase = '';
  await install(process.argv.includes('--force'), undefined, (p, received, total) => {
    if (p !== phase) console.log(`  ${(phase = p)}${p === 'download' && total ? ` (${(total / 1e6).toFixed(0)} MB)` : ''}`);
    else if (p === 'extract' && received === total) console.log(`  ${total} cheat files`);
  });
  const s = status();
  console.log(`Cheats: ${CLASSIC.map((c) => `${c} ${s.counts[c]}`).join(', ')} (${(s.bytes / 1e6).toFixed(1)} MB)`);
}
