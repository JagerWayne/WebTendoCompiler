// Self-check for the update checker, installer rollback and process manager. Uses temp folders only.
// The live part runs when romdev is installed: bun backend/check-updates.ts
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { BUILDS } from './common';

process.env.ROMDEV_PORT ??= '7421'; // read when types.ts loads, so set before the imports below
const { checkUpdates, updateRomdev, newer, updatesApi, parsePacmanDb, latestToolchains } = await import('./updates');
const { installRomdev, addGraphics, PRUNE } = await import('./romdev/install');
const { installedVersion, romdevEnv, start, stop, status, callTool, romdevApi } = await import('./romdev/manager');

let failed = 0;
const check = (ok: boolean, name: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) failed++;
};

const tmp = join(BUILDS, `check-updates-${process.pid}`);
const dir = join(tmp, 'romdev');
const cache = join(tmp, 'cache.json');
const fake = (root: string, version: string) => {
  mkdirSync(join(root, 'node_modules', 'romdevtools'), { recursive: true });
  writeFileSync(join(root, 'node_modules', 'romdevtools', 'package.json'), JSON.stringify({ version }));
};
let calls = 0; // counts registry requests only
const registry = (version: string) => async (url: string) => {
  if (!url.includes('npmjs')) throw new Error('not the registry');
  calls++;
  return Response.json({ version });
};
const offline = async (): Promise<Response> => {
  throw new Error('offline');
};
// A pacman database with one desc file per package, gzipped like the real one.
const tarOf = (files: Record<string, string>) => {
  const parts: Buffer[] = [];
  for (const [name, body] of Object.entries(files)) {
    const head = Buffer.alloc(512);
    head.write(name, 0);
    head.write(body.length.toString(8).padStart(11, '0') + '\0', 124);
    parts.push(head, Buffer.from(body), Buffer.alloc(Math.ceil(body.length / 512) * 512 - body.length));
  }
  parts.push(Buffer.alloc(1024));
  return new Uint8Array(gzipSync(Buffer.concat(parts)));
};
const desc = (name: string, version: string) => `%NAME%\n${name}\n\n%VERSION%\n${version}\n\n`;
const log = () => {};

try {
  fake(dir, '1.0.0');
  check(newer('1.10.0', '1.9.9') && !newer('1.0.0', '1.0.0') && !newer('0.9.0', '1.0.0'), 'version comparison');

  let r = await checkUpdates({ get: offline, dir, cache });
  check(r.offline === true && r.latestVersion === null && !r.updateAvailable && r.currentVersion === '1.0.0', 'offline with no cache');

  r = await checkUpdates({ get: registry('1.0.0'), dir, cache });
  check(!r.updateAvailable && r.latestVersion === '1.0.0' && !r.offline, 'current version');

  calls = 0;
  r = await checkUpdates({ get: registry('1.1.0'), dir, cache });
  check(calls === 0 && r.latestVersion === '1.0.0', 'answer is cached');

  r = await checkUpdates({ force: true, get: registry('1.1.0'), dir, cache });
  check(calls === 1 && r.updateAvailable && r.latestVersion === '1.1.0', 'force asks again and finds an older install');

  r = await checkUpdates({ force: true, get: offline, dir, cache });
  check(r.offline === true && r.latestVersion === '1.1.0', 'offline keeps the last known answer');

  writeFileSync(cache, JSON.stringify({ latestVersion: '1.0.0', checkedAt: new Date(Date.now() - 7 * 3600_000).toISOString() }));
  r = await checkUpdates({ get: registry('1.2.0'), dir, cache });
  check(r.latestVersion === '1.2.0', 'cache expires after six hours');

  const fallback = async (u: string) => (u.includes('npmjs') ? new Response('', { status: 500 }) : Response.json({ tag_name: 'v1.3.0' }));
  r = await checkUpdates({ force: true, get: fallback, dir, cache });
  check(r.latestVersion === '1.3.0', 'GitHub releases fallback');

  check(r.components.some((c) => c.name === 'bun' && c.version === Bun.version), 'components listed');
  check(r.toolchains.map((t) => t.name).join() === 'GBDK-2020,libdragon,devkitARM,devkitPPC,devkitA64', 'toolchains listed');

  const pacmanDb = tarOf({ 'devkitarm-gcc-14.2.0-1/desc': desc('devkitarm-gcc', '14.2.0-1'), 'devkitarm-gcc-14.2.0-1/files': 'x' });
  check(JSON.stringify(parsePacmanDb(pacmanDb)) === '{"devkitarm-gcc":"14.2.0-1"}', 'pacman db: package and version read');
  const dkpDb = 'https://pkg.devkitpro.org/packages/windows/x86_64/dkp-windows.db';
  const toolchainServer = async (url: string) => {
    if (url.includes('/releases/latest')) return Response.json({ tag_name: 'v4.6.1' });
    if (url.includes('/commits/trunk')) return Response.json({ sha: 'a'.repeat(40) });
    if (url === dkpDb) return new Response(tarOf({ 'devkitarm-gcc-14.2.0-1/desc': desc('devkitarm-gcc', '14.2.0-1'), 'devkitppc-gcc-15.0.0-1/desc': desc('devkitppc-gcc', '15.0.0-1') }));
    throw new Error('not here');
  };
  const lt = await latestToolchains(toolchainServer);
  check(lt['GBDK-2020'] === '4.6.1' && lt.libdragon === 'a'.repeat(40) && lt.devkitARM === '14.2.0-1' && lt.devkitPPC === '15.0.0-1' && !('devkitA64' in lt), 'toolchain latest versions; missing package left out');
  check(Object.keys(await latestToolchains(offline)).length === 0, 'toolchains offline: none reported, no throw');

  // Failed updates: the old copy, and romdev's home folder, must survive every one.
  mkdirSync(join(dir, 'home'), { recursive: true });
  writeFileSync(join(dir, 'home', 'keep'), 'x');
  const download = async (staging: string) => {
    fake(staging, '2.0.0');
    for (const p of PRUNE) mkdirSync(join(staging, 'node_modules', p), { recursive: true });
  };
  const intact = () => installedVersion(dir) === '1.0.0' && existsSync(join(dir, 'home', 'keep')) && !existsSync(`${dir}.staging`);
  const rejects = (p: Promise<unknown>) => p.then(() => false, () => true);

  const gles = join(dir, 'node_modules', 'native-gles');
  mkdirSync(gles, { recursive: true });
  writeFileSync(join(gles, 'package.json'), '{ "version": "0.6.1" }');
  const warned: string[] = [];
  await addGraphics(dir, (l) => warned.push(l), async () => new Response('tampered'));
  check(warned[0]?.includes('checksum mismatch') && !existsSync(join(gles, 'dist')), 'tampered graphics download is not unpacked');
  rmSync(gles, { recursive: true });
  check(await rejects(installRomdev('2.0.0', log, dir, { fetch: async () => { throw new Error('no network'); } })) && intact(), 'failed download changes nothing');
  check(await rejects(installRomdev('2.0.0', log, dir, { fetch: download, health: async () => { throw new Error('boom'); } })) && intact(), 'failed health check changes nothing');
  const lateFail = async (d: string) => {
    if (d === dir) throw new Error('boom after swap');
  };
  check(await rejects(installRomdev('2.0.0', log, dir, { fetch: download, health: lateFail })) && intact(), 'failure after the swap rolls back');
  check(await rejects(installRomdev('latest; calc', log, dir, { fetch: download })) && intact(), 'odd version string refused');

  await installRomdev('2.0.0', log, dir, { fetch: download, health: async () => {} });
  check(installedVersion(dir) === '2.0.0' && installedVersion(`${dir}.previous`) === '1.0.0', 'good update swaps and keeps the previous copy');
  check(JSON.stringify(JSON.parse(readFileSync(join(dir, 'installed.json'), 'utf8')).pruned) === JSON.stringify(PRUNE), 'install records its prune list');
  check(!PRUNE.includes('romdev-core-parallel-n64') && !PRUNE.includes('romdev-toolchain-mips-gcc') && PRUNE.includes('romdev-core-beetle-psx-hw'), 'N64 packages kept, PS1 core still pruned');
  check(!existsSync(join(dir, 'node_modules', 'romdev-core-gpgx')) && readFileSync(join(dir, 'node_modules', 'romdev-toolchain-m68k-gcc', 'index.js'), 'utf8').includes('finalizeGenesisRom'), 'prune and stub applied');

  let asked = '';
  const install = async (v: string) => ((asked = v), v);
  await updateRomdev(log, { get: registry('2.0.0'), dir, cache, install });
  check(asked === '', 'no reinstall when already latest');
  await updateRomdev(log, { get: registry('2.1.0'), dir, cache, install });
  check(asked === '2.1.0', 'update installs the latest');
  check(await rejects(updateRomdev(log, { get: offline, dir, cache, install })), 'update offline fails cleanly');

  process.env.HOST = '0.0.0.0';
  process.env.PORT = '1';
  const env = romdevEnv(dir);
  check(!('HOST' in env) && !('PORT' in env) && env.USERPROFILE.startsWith(dir) && env.HOME.startsWith(dir), 'child environment is contained');
  delete process.env.HOST;
  delete process.env.PORT;

  const req = (path: string, method = 'GET') => ({ req: new Request(`http://localhost${path}`, { method }), url: new URL(`http://localhost${path}`) });
  const a = req('/api/updates/romdev');
  const b = req('/api/romdev/stop');
  check((await updatesApi(a.req, a.url, 'romdev')) === null && (await romdevApi(b.req, b.url, 'stop')) === null, 'mutations need POST');

  if (installedVersion()) {
    const port = Number(process.env.ROMDEV_PORT);
    const squatter = Bun.serve({ hostname: '127.0.0.1', port, fetch: () => Response.json({ ok: true }) });
    let s = await start();
    check(!s.running && !!s.error?.includes('another program'), 'taken port is reported, not adopted');
    await stop();
    check((await fetch(`http://127.0.0.1:${port}/`)).ok, 'the other program is left running');
    squatter.stop(true);

    s = await start();
    check(s.running && s.version === installedVersion(), `starts on ${port}${s.error ? ` (${s.error})` : ''}`);
    const call = await callTool('platform', { op: 'list', platform: 'nes' });
    check(call.ok && call.text.includes('nes'), 'tool call over MCP');
    s = await stop();
    check(!s.running && !(await status()).error, 'stop frees the port (whole process tree)');
  } else console.log('SKIP  live server checks: romdev is not installed');
} finally {
  await stop();
  rmSync(tmp, { recursive: true, force: true });
}

console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
