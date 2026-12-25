// Self-check for LAN access control. Binds 0.0.0.0 on a spare port for about a second.
// Usage: runtime\bun\bun.exe backend\check-lan.ts
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './common';
import { createLan } from './lan';

let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failed++;
};

const port = Number(process.env.PORT ?? 4791);
const stateFile = join(ROOT, 'runtime', `lan-check-${port}.json`);
const make = () => createLan({ port, token: 'tok', stateFile, hostname: '0.0.0.0' });
let lan = make();
const server = Bun.serve({
  hostname: '0.0.0.0',
  port,
  fetch: async (req, s) => (await lan.handle(s, req, new URL(req.url))) ?? new Response(lan.isLocal(s, req) ? 'local' : 'remote'),
});

try {
  const pin = lan.banner()[1].slice(-6);
  const address = lan.banner()[0].match(/http:\/\/([\d.]+):/)?.[1];
  if (!address) throw new Error('no network address to test with');
  const local = `http://127.0.0.1:${port}`;
  const remote = `http://${address}:${port}`;
  const get = (url: string, init?: RequestInit) => fetch(url, init);
  const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(url, { method: 'POST', body: JSON.stringify(body), headers });
  const status = async (p: Promise<Response>) => (await p).status;

  check((await (await get(`${local}/`)).text()) === 'local', 'loopback is local');
  check((await (await get(`${remote}/`)).text()) === 'remote', 'LAN address is not local (no token injection)');
  const health = await (await get(`${remote}/api/health`)).json();
  check(health.authRequired === true && Object.keys(health).length === 2, 'remote health is minimal');
  for (const path of ['/api/projects', '/api/lan', '/builds/x/game.nes', '/%62uilds/x/game.nes', '//builds/x/game.nes'])
    check((await status(get(remote + path))) === 401, `remote GET ${path} is 401`);
  for (const path of ['/api/compile', '/api/decompile', '/api/server/restart', '/api/server/stop'])
    check((await status(post(remote + path, {}))) === 401, `remote POST ${path} is 401`);
  check((await status(post(`${remote}/api/compile`, {}, { 'x-wt-token': 'tok' }))) === 401, 'the loopback token does not work remotely');
  check((await status(get(`${remote}/api/projects`, { headers: { host: `127.0.0.1:${port}` } }))) === 401, 'spoofed Host does not make a client local');
  check((await status(get(`${remote}/api/projects`, { headers: { host: `evil.test:${port}` } }))) === 403, 'unknown Host is 403');
  check((await status(post(`${local}/api/compile`, {}))) === 401, 'loopback POST without the token is 401');
  check((await status(post(`${local}/api/compile`, {}, { 'x-wt-token': 'tok' }))) === 200, 'loopback POST with the token passes');
  check((await (await get(`${local}/api/lan`)).json()).pin === pin, 'loopback sees the PIN');

  check((await status(post(`${remote}/api/auth`, { pin: pin === '000000' ? '000001' : '000000' }))) === 401, 'wrong PIN is 401');
  const ok = await post(`${remote}/api/auth`, { pin });
  const cookie = ok.headers.get('set-cookie') ?? '';
  check(ok.status === 200 && /HttpOnly; SameSite=Strict/.test(cookie), 'right PIN sets an HttpOnly, Strict cookie');
  const session = (await ok.json()).token as string;
  const headers = { cookie: cookie.split(';')[0] };
  check((await status(post(`${remote}/api/compile`, {}, headers))) === 200, 'cookie allows a mutation');
  check((await status(post(`${remote}/api/compile`, {}, { authorization: `Bearer ${session}` }))) === 200, 'Bearer allows a mutation');
  check((await status(post(`${remote}/api/compile`, {}, { ...headers, origin: 'http://evil.test' }))) === 403, 'foreign Origin is 403');
  check(!('pin' in (await (await get(`${remote}/api/lan`, { headers })).json())), 'paired phone is not sent the PIN');

  lan.keepForRestart();
  lan = make();
  check((await status(get(`${remote}/api/projects`, { headers }))) === 200 && !existsSync(stateFile), 'session survives an app restart, state file removed');
  lan = make();
  check((await status(get(`${remote}/api/projects`, { headers }))) === 401, 'a fresh start drops old sessions');

  const newPin = lan.banner()[1].slice(-6);
  const codes: number[] = [];
  for (let i = 0; i < 12; i++) codes.push(await status(post(`${remote}/api/auth`, { pin: newPin === '000000' ? '000001' : '000000' })));
  check(codes.slice(0, 10).every((c) => c === 401) && codes[10] === 429, 'PIN guessing is rate limited');
  check((await status(post(`${remote}/api/auth`, { pin: newPin }))) === 429, 'even the right PIN waits during the lockout');
} finally {
  server.stop(true);
  rmSync(stateFile, { force: true });
}

process.exit(failed ? 1 : 0);
