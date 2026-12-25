// Self-check for the emulator launcher: loopback vs LAN, path and build-file validation, argv.
// Binds 0.0.0.0 on a spare port and pairs a fake LAN client. Writes only a temp config and one
// temp build folder, both removed afterwards. Usage: runtime\bun\bun.exe backend\check-launcher.ts
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUILDS, ROOT } from './common';
import { createLan } from './lan';
import { exePath, launcherApi, spawnEmulator } from './launcher';

let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failed++;
};

const port = Number(process.env.PORT ?? 4792);
const stateFile = join(ROOT, 'runtime', `launcher-check-lan-${port}.json`);
const configFile = join(ROOT, 'runtime', `launcher-check-${port}.json`);
const job = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
const jobDir = join(BUILDS, job);
const exe = process.execPath; // an existing absolute .exe on Windows
const launched: [string, string][] = [];
const fakeLaunch = async (e: string, f: string) => void launched.push([e, f]);

const lan = createLan({ port, token: 'tok', stateFile, hostname: '0.0.0.0' });
const server = Bun.serve({
  hostname: '0.0.0.0',
  port,
  async fetch(req, s) {
    const url = new URL(req.url);
    const handled = await lan.handle(s, req, url);
    if (handled) return handled;
    if (url.pathname === '/api/launcher' || url.pathname === '/api/launcher/open') {
      const r = await launcherApi(req, url, url.pathname.split('/')[3], lan.isLocal(s, req), { file: configFile, launch: fakeLaunch });
      return r ?? new Response('not found', { status: 404 });
    }
    return new Response('other', { status: 404 });
  },
});

try {
  const pin = lan.banner()[1].slice(-6);
  const address = lan.banner()[0].match(/http:\/\/([\d.]+):/)?.[1];
  if (!address) throw new Error('no network address to test with');
  const local = `http://127.0.0.1:${port}/api/launcher`;
  const remote = `http://${address}:${port}/api/launcher`;
  const tok = { 'x-wt-token': 'tok', 'content-type': 'application/json' };
  const send = (url: string, method: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });
  const status = async (p: Promise<Response>) => (await p).status;
  const nesFile = join(jobDir, 'game.nes');

  mkdirSync(jobDir, { recursive: true });
  writeFileSync(nesFile, 'x');
  writeFileSync(join(jobDir, 'game.txt'), 'x');

  // ---- unit: path validation ----
  check(exePath(exe) === exe, 'an existing absolute .exe is accepted');
  const refused = (v: unknown) => { try { exePath(v); return false; } catch { return true; } };
  for (const bad of ['bun.exe', 'C:\\x.txt', '\\\\server\\share\\x.exe', '\\\\?\\C:\\x.exe', 'C:\\x.exe:stream.exe', 'C:\\nope\\nope.exe', `${exe.slice(0, 2)}\\..\\${exe.slice(3)}`, 42])
    check(refused(bad), `refused path: ${String(bad)}`);

  // ---- loopback ----
  let r = await send(local, 'GET');
  check(r.status === 200 && JSON.stringify(await r.json()) === '{"allowed":true,"emulators":{}}', 'loopback GET: allowed, nothing set yet');
  check(await status(send(local, 'PUT', { system: 'nes', path: exe })) === 401, 'loopback PUT without the token is 401');
  check(await status(send(local, 'PUT', { system: 'nes', path: exe }, { ...tok, origin: 'http://evil.test' })) === 403, 'loopback PUT with a foreign Origin is 403');
  check(await status(send(local, 'PUT', { system: 'nes', path: exe }, { ...tok, host: `evil.test:${port}` })) === 403, 'unknown Host is 403');
  check(await status(send(local, 'PUT', { system: 'xx', path: exe }, tok)) === 400, 'unknown system is 400');
  check(await status(send(local, 'PUT', { system: 'nes', path: 'bun.exe' }, tok)) === 400, 'relative path is 400');
  check(await status(send(local, 'PUT', { system: 'nes', path: 'C:\\x.txt' }, tok)) === 400, 'non-.exe path is 400');
  check(await status(send(local, 'PUT', { system: 'nes', path: '\\\\server\\share\\x.exe' }, tok)) === 400, 'UNC path is 400');
  check(await status(send(local, 'PUT', { system: 'nes', path: 'C:\\nope\\nope.exe' }, tok)) === 400, 'missing .exe is 400');
  r = await send(local, 'PUT', { system: 'nes', path: exe }, tok);
  check(r.status === 200 && (await r.json()).emulators.nes === exe, 'loopback PUT saves the emulator');
  check(await status(send(`${local}/open`, 'POST', { system: 'nes', jobId: job, name: 'game.nes' })) === 401, 'open without the token is 401');

  const open = (body: unknown, headers: Record<string, string> = tok) => send(`${local}/open`, 'POST', body, headers);
  check(await status(open({ system: 'snes', jobId: job, name: 'game.nes' })) === 400, 'open with no SNES emulator is 400');
  check(await status(open({ system: 'nes', jobId: '../../etc', name: 'game.nes' })) === 400, 'bad jobId is 400');
  check(await status(open({ system: 'nes', jobId: job, name: '../../game.nes' })) === 400, 'name traversal is 400');
  check(await status(open({ system: 'nes', jobId: job, name: 'game.txt' })) === 400, 'wrong extension for NES is 400');
  check(await status(open({ system: 'nes', jobId: job, name: 'missing.nes' })) === 400, 'missing build file is 400');
  check(await status(open({ system: 'nes', jobId: '0000000-00000000', name: 'game.nes' })) === 400, 'build from another job folder is 400');
  check(launched.length === 0, 'no launch happened for any rejected request');
  r = await open({ system: 'nes', jobId: job, name: 'game.nes' });
  check(r.status === 200 && launched.length === 1 && launched[0][0] === exe && launched[0][1] === nesFile, 'valid open launches argv [emulator, artifact]');

  // ---- LAN ----
  r = await send(remote, 'GET');
  check(r.status === 401, 'unpaired LAN GET is 401 (PIN first)');
  r = await send(`http://${address}:${port}/api/auth`, 'POST', { pin: pin === '000000' ? '000001' : '000000' });
  check(r.status === 401, 'wrong PIN is 401');
  r = await send(`http://${address}:${port}/api/auth`, 'POST', { pin });
  const cookie = { cookie: (r.headers.get('set-cookie') ?? '').split(';')[0] };
  check(r.status === 200 && cookie.cookie.startsWith('wt_session='), 'paired LAN client has a session cookie');

  r = await send(remote, 'GET', undefined, cookie);
  check(r.status === 200 && JSON.stringify(await r.json()) === '{"allowed":false,"emulators":{}}', 'LAN GET is {allowed:false, emulators:{}} (no paths leaked)');
  check(await status(send(remote, 'PUT', { system: 'nes', path: exe }, { ...cookie, 'content-type': 'application/json' })) === 403, 'LAN PUT is 403');
  check(await status(send(remote, 'PUT', { system: 'nes', path: exe }, { ...cookie, host: `127.0.0.1:${port}` })) === 403, 'LAN PUT with a spoofed loopback Host is 403');
  check(await status(send(`http://${address}:${port}/api/launcher/open`, 'POST', { system: 'nes', jobId: job, name: 'game.nes' }, cookie)) === 403, 'LAN open is 403');
  check(await status(send(`http://${address}:${port}/api/launcher/open`, 'POST', { system: 'nes', jobId: job, name: 'game.nes' }, { ...cookie, host: `127.0.0.1:${port}` })) === 403, 'LAN open with a spoofed loopback Host is 403');
  check(launched.length === 1, 'LAN requests launched nothing');

  // ---- real spawn: argv array, no shell, the 'spawn' event before resolve ----
  const probe = join(jobDir, 'probe.nes');
  writeFileSync(probe, 'process.exit(0)');
  await spawnEmulator(exe, probe);
  check(true, 'spawnEmulator resolves once the process has started');
  let threw = false;
  try { await spawnEmulator(join(jobDir, 'nope.exe'), probe); } catch { threw = true; }
  check(threw, 'spawnEmulator rejects when the program cannot start');
} finally {
  server.stop(true);
  rmSync(jobDir, { recursive: true, force: true });
  rmSync(configFile, { force: true });
  rmSync(stateFile, { force: true });
}

console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
