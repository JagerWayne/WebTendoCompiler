// Self-check for the cheat database. Usage: bun backend/check-cheatdb.ts
// Uses the real database in ./cheats when present, otherwise a tiny generated one in builds/.
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { BUILDS, ROOT } from './common';

const real = existsSync(join(ROOT, 'cheats', 'index.json'));
const temp = join(BUILDS, 'check-cheatdb');
rmSync(temp, { recursive: true, force: true });
mkdirSync(temp, { recursive: true });
if (!real) process.env.WT_CHEATS_DIR = join(temp, 'cheats');
const { cheatsApi, extract, wanted, match, search } = await import('./cheatdb');

let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failed++;
};

/** A store-only zip. */
function zip(files: Record<string, string>): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const [n, d] = [Buffer.from(name), Buffer.from(text)];
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt32LE(crc32(d), 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    local.push(h, n, d);
    central.push(c, n);
    offset += 30 + n.length + d.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dir, end]);
}

const cht = 'cheats = 1\n\ncheat0_desc = "Infinite Lives"\ncheat0_code = "SXIOPO"\ncheat0_enable = false\n';
const nes = 'Nintendo - Nintendo Entertainment System';
await Bun.write(join(temp, 'a.zip'), zip({
  [`${nes}/Super Mario Bros. (World).cht`]: cht,
  [`libretro-database-master/cht/Nintendo - Game Boy/Pokémon (USA).cht`]: cht,
  [`${nes}/../../escape.cht`]: cht,
  [`${nes}/..\\escape.cht`]: cht,
  'Sega - Mega Drive - Genesis/Sonic (USA).cht': cht,
  [`${nes}/readme.txt`]: 'no',
}));
const index = await extract(join(temp, 'a.zip'), join(temp, 'out'));
check(index.games.length === 2, 'only supported consoles and safe .cht names are extracted');
check(!existsSync(join(temp, 'escape.cht')) && !existsSync(join(BUILDS, 'escape.cht')) && readdirSync(join(temp, 'out', 'nes')).length === 1, 'zip-slip entries write nothing');
check(wanted('constructor/x.cht') === null && wanted(`${nes}/C:x.cht`) === null, 'odd folder and file names are refused');
check(index.games.some((g) => g.title === 'Pokémon' && g.norm === 'pokemon' && g.region === 'USA' && g.console === 'gb'), 'title, region and accents are normalised');
check(match(index.games, 'SUPER MARIOBROS', 'nes').length === 1 && match(index.games, 'Zelda', 'nes').length === 0, 'header-style names match, unrelated ones do not');
check(search(index.games, 'mario bros', 'nes').length === 1 && search(index.games, 'smrio', 'nes').length === 1, 'substring and fuzzy search');

if (!real) {
  // No database yet: build one from the fixture by hand so the routes can still be tested.
  const out = join(temp, 'out');
  await Bun.write(join(out, 'index.json'), JSON.stringify(index));
  const { renameSync } = await import('node:fs');
  renameSync(out, join(temp, 'cheats'));
}

const call = async (path: string, method = 'GET') => {
  const url = new URL(`http://localhost/api/cheats/${path}`);
  const res = await cheatsApi(new Request(url, { method }), url, url.pathname.split('/')[3] || undefined);
  return { status: res?.status, body: res ? await res.json() : undefined };
};

const status = (await call('status')).body;
check(status.installed && status.counts.nes > 0, `status: ${JSON.stringify(status.counts)}, ${(status.bytes / 1e6).toFixed(1)} MB`);
const found = (await call(`search?console=nes&q=${encodeURIComponent('super mario bros')}`)).body;
check(found.total > 0 && /mario/i.test(found.results[0].title), `search: ${found.total} results, first "${found.results[0]?.title}"`);
const matched = (await call(`match?console=nes&name=${encodeURIComponent('Super Mario Bros. (World).nes')}`)).body;
check(matched.results.length > 0, `match: ${matched.results[0]?.path}`);
const file = (await call(`file?console=nes&path=${encodeURIComponent(matched.results[0].path)}`)).body;
check(file.entries?.length > 0 && typeof file.skipped === 'number', `file: ${file.entries?.length} entries, ${file.skipped} skipped`);
for (const evil of ['../index.json', '..\\index.json', '../../package.json', '../snes/x.cht', 'C:\\Windows\\win.ini', ''])
  check((await call(`file?console=nes&path=${encodeURIComponent(evil)}`)).status === 404, `file rejects path "${evil}"`);
check((await call(`file?console=..&path=index.json`)).status === 404, 'file rejects console ".."');
check((await call(`search?console=${encodeURIComponent('../nes')}&q=mario`)).body.total === 0, 'search with a traversal console finds nothing');

if (real) {
  // Every real file must come back as entries or a clean error, never a throw.
  const all = (await import(join(ROOT, 'cheats', 'index.json'))).default.games as { console: string; path: string }[];
  let empty = 0, broken = 0, skipped = 0;
  for (const g of all) {
    const r = await call(`file?console=${g.console}&path=${encodeURIComponent(g.path)}`);
    if (r.status !== 200) broken++;
    else { skipped += r.body.skipped; if (!r.body.entries.length) empty++; }
  }
  check(broken < all.length / 100, `all ${all.length} real files: ${broken} unreadable, ${empty} with no entries, ${skipped} cheats skipped`);
}

rmSync(temp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
