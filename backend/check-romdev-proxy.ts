// Self-check for the romdev proxy against a fake upstream.
// LIVE=1 ROMDEV_PORT=<port of a running romdev> also checks it against the real server.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECTS, ROOT } from './common';

const live = !!process.env.LIVE;
let seen: { method: string; body: string; headers: Headers }[] = [];
let reply: (body: any) => Response = () => Response.json({ jsonrpc: '2.0', id: 1, result: {} });
const fake = live ? null : Bun.serve({
  port: 0,
  async fetch(req) {
    const body = await req.text();
    seen.push({ method: req.method, body, headers: req.headers });
    return reply(body ? JSON.parse(body) : null);
  },
});
if (fake) process.env.ROMDEV_PORT = String(fake.port);
const { mcpProxy } = await import('./romdev/proxy');

let failed = 0;
const check = (ok: boolean, name: string, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !extra ? '' : `  ${extra.slice(0, 400)}`}`);
};
const send = (body: unknown, project?: string, headers: Record<string, string> = {}, method = 'POST') => {
  const url = new URL(`http://127.0.0.1:4747/api/mcp/romdev${project ? `?project=${project}` : ''}`);
  return mcpProxy(new Request(url, { method, headers: { host: url.host, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, ...(method === 'POST' && { body: JSON.stringify(body) }) }), url);
};
const call = (name: string, args: object, id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });

const dir = join(PROJECTS, 'zz-proxy-check');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'project.json'), '{"system":"gba"}');
const P = dir.replaceAll('\\', '/');
const outside = ROOT.replaceAll('\\', '/');

try {
  // Allowed calls reach romdev; refused ones never do.
  const allow = async (label: string, body: unknown, project?: string) => {
    seen = [];
    const text = await (await send(body, project)).text();
    check(seen.length === 1 && !text.includes('WebTendoCompiler:'), `allows ${label}`, text);
  };
  const refuse = async (label: string, body: unknown, project?: string) => {
    seen = [];
    const text = await (await send(body, project)).text();
    check(seen.length === 0 && text.includes('WebTendoCompiler:'), `refuses ${label}`, text);
  };

  if (!live) {
    for (const p of ['nes', 'snes', 'gb', 'gbc', 'gba', 'n64', 'nds']) {
      await allow(`platform ${p}`, call('build', { output: 'rom', platform: p, sourcePath: `${P}/main.c` }));
      await allow(`fork ${p}/platformer`, call('examples', { op: 'fork', example: `${p}/platformer`, name: 'g', path: `${P}/new` }));
    }
    for (const p of ['vb', 'pocket', 'megaduck', 'genesis', 'ps1', 'dreamcast', 'pico-8', 'pico8', 'megadrive', 'GBA']) {
      await refuse(`platform ${p}`, call('build', { output: 'rom', platform: p, path: P }));
      await refuse(`fork ${p}/x`, call('examples', { op: 'fork', example: `${p}/x`, name: 'g', path: P }));
    }
    await refuse('nested platform', call('input', { op: 'sequence', steps: [{ platform: 'genesis' }] }));
    await refuse('platform inside a JSON string', call('frame', { op: 'step', auto: '{"platform":"ps1"}' }));
    await refuse('importArt source platform', call('importArt', { from: 'rom', sourcePlatform: 'genesis', sourceRom: `${P}/a.nes` }));
    await refuse('recompile', call('disasm', { target: 'recompile', path: `${P}/a.nes` }));
    await refuse('foreign ROM file', call('disasm', { target: 'rom', path: `${P}/a.sms` }));
    await allow('DS ROM file', call('disasm', { target: 'rom', path: `${P}/a.nds` }));
    await refuse('PS1 disc image', call('disasm', { target: 'rom', path: `${P}/a.cue` }));
    await allow('N64 ROM file', call('disasm', { target: 'rom', path: `${P}/a.z64` }));
    await refuse('N64 ROM in a GBA project', call('loadMedia', { platform: 'gba', path: `${P}/a.z64` }), 'zz-proxy-check');
    await allow('N64 core', call('loadMedia', { platform: 'n64', core: 'parallel_n64', path: `${P}/a.z64` }));
    await refuse('foreign ROM as gba', call('loadMedia', { platform: 'gba', path: `${P}/a.md` }));
    await refuse('foreign audio target', call('encodeAudio', { target: 'xgm2' }));
    await refuse('second core for another console', call('loadMedia', { platform: 'snes', core: 'flycast', path: `${P}/a.sfc` }));
    await refuse('unknown tool', call('shell', {}));
    for (const t of ['decomp', 'wasm', 'pack']) await refuse(`tool ${t}`, call(t, { op: 'x' }));
    await refuse('policy script', call('input', { op: 'policy', script: '() => ({})' }));
    await refuse('active bezel', call('loadMedia', { platform: 'gba', path: `${P}/a.gba`, useActiveBezel: true }));
    await refuse('path outside projects', call('files', { op: 'read', path: `${outside}/runtime/session-token` }));
    await refuse('traversal', call('files', { op: 'read', path: `${P}/../../runtime/session-token` }));
    await refuse('relative path', call('files', { op: 'write', path: 'evil.txt', text: 'x' }));
    await refuse('UNC path', call('files', { op: 'read', path: '\\\\server\\share\\a' }));
    await refuse('nested path', call('build', { output: 'rom', platform: 'gba', sourcesPaths: { 'main.c': `${outside}/backend/server.ts` } }));
    await refuse('virtual file name traversal', call('build', { output: 'rom', platform: 'gba', sources: { '../x.c': '' } }));
    await refuse('path in toolchain options', call('build', { output: 'rom', platform: 'gba', path: P, options: ['-include/etc/x'] }));
    await refuse('frame map path', call('frame', { op: 'cycles', map: `${outside}/x.map` }));
    await refuse('examples fork outside', call('examples', { op: 'fork', example: 'gba/platformer', name: 'g', path: 'C:/Temp/x' }));
    await refuse('fork without a console', call('examples', { op: 'fork', example: 'platformer', name: 'g', path: P }));
    await refuse('a batch with one bad call', [call('host', { op: 'pause' }), call('build', { output: 'rom', platform: 'ps1' }, 2)]);
    await refuse('resources/read', { jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'file:///c:/x' } });
    await refuse('a missing project', call('host', { op: 'pause' }), 'zz-none');

    await allow('source text that mentions paths', call('files', { op: 'write', path: `${P}/a.c`, text: '#include "../x.h" /* C:/y */' }));
    await allow('notification', { jsonrpc: '2.0', method: 'notifications/initialized' });
    await allow('locked console', call('build', { output: 'run', platform: 'gba', path: P, outputPath: `${P}/g.gba` }), 'zz-proxy-check');
    await refuse('another console in a locked project', call('build', { output: 'run', platform: 'nes', path: P }), 'zz-proxy-check');
    await refuse('another ROM type in a locked project', call('disasm', { target: 'rom', path: `${P}/a.nes` }), 'zz-proxy-check');
    await refuse('a path in another project', call('files', { op: 'read', path: `${PROJECTS}/other/a.c` }), 'zz-proxy-check');

    seen = [];
    await send(call('host', { op: 'pause' }), undefined, { cookie: 'wt_session=s', authorization: 'Bearer s', 'x-wt-token': 't', 'mcp-session-id': 'abc', 'x-romdev-context': 'small' });
    const h = seen[0]?.headers;
    check(!!h && h.get('mcp-session-id') === 'abc' && h.get('x-romdev-context') === 'small' && !h.get('cookie') && !h.get('authorization') && !h.get('x-wt-token'), 'forwards session headers, not credentials');
    check((await send(call('host', { op: 'pause' }), undefined, { origin: 'http://evil.example' })).status === 403, 'refuses a foreign origin');
    seen = [];
    await send(null, undefined, { 'mcp-session-id': 'abc' }, 'DELETE');
    check(seen[0]?.method === 'DELETE', 'passes DELETE through');

    const listing = { jsonrpc: '2.0', id: 7, result: { tools: [{ name: 'decomp' }, { name: 'build', inputSchema: { properties: { platform: { enum: ['nes', 'genesis'] } } } }] } };
    for (const sse of [false, true]) {
      reply = () => (sse ? new Response(`event: message\ndata: ${JSON.stringify(listing)}\n\n`, { headers: { 'content-type': 'text/event-stream' } }) : Response.json(listing));
      const text = await (await send({ jsonrpc: '2.0', id: 7, method: 'tools/list' })).text();
      check(!text.includes('decomp') && !text.includes('genesis') && text.includes('"nes"') && (!sse || text.startsWith('event: message\ndata: ')), `filters tools/list (${sse ? 'SSE' : 'JSON'})`, text);
    }
    reply = () => Response.json({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ platforms: [{ platform: 'nes' }, { platform: 'n64' }, { platform: 'ps1' }], ids: ['gb/puzzle', 'genesis/shmup'], fork: { example: 'amiga/platformer' }, examples: [{ example: 'c64/racing' }] }) }] } });
    const text = await (await send(call('platform', { op: 'list' }))).text();
    check(text.includes('gb/puzzle') && text.includes('n64') && !text.includes('ps1') && !text.includes('genesis') && !text.includes('amiga') && !text.includes('c64'), 'filters listing results', text);

    fake!.stop(true);
    check((await send(call('host', { op: 'pause' }))).status === 503, 'reports 503 when romdev is down');
  } else {
    const parse = (t: string) => JSON.parse(t.startsWith('{') ? t : t.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).pop()!);
    const init = await send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } } });
    const sid = { 'mcp-session-id': init.headers.get('mcp-session-id') ?? '' };
    check(init.ok && !!sid['mcp-session-id'], 'live: initialize', await init.text());
    await send({ jsonrpc: '2.0', method: 'notifications/initialized' }, undefined, sid);
    const rpc = async (body: unknown) => parse(await (await send(body, undefined, sid)).text());
    const list = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const names = list.result.tools.map((t: any) => t.name);
    check(names.includes('build') && !names.includes('decomp') && !names.includes('wasm'), 'live: tools/list filtered', names.join(' '));
    const platforms = JSON.stringify(await rpc(call('platform', { op: 'list', slim: true }, 3)));
    check(platforms.includes('snes') && !/"(platform|id)\\?":\\?"(genesis|ps1|pico8)/.test(platforms), 'live: platform list filtered', platforms);
    const examples = JSON.stringify(await rpc(call('examples', { op: 'list' }, 6)));
    check(examples.includes('gba/platformer') && !/(genesis|ps1|c64|amiga|pico8)\//.test(examples), 'live: examples list filtered', examples.match(/.{80}(genesis|ps1|c64|amiga|pico8)\//)?.[0]);
    for (const p of ['nes', 'snes', 'gb', 'gbc', 'gba']) {
      const fork = await rpc(call('examples', { op: 'fork', example: `${p}/platformer`, name: 'g', path: `${P}/${p}` }, 4));
      const built = JSON.stringify(await rpc(call('build', { output: 'run', platform: p, path: `${P}/${p}`, outputPath: `${P}/${p}.${p === 'snes' ? 'sfc' : p}` }, 5)));
      check(!fork.error && !fork.result.isError && /\\"ok\\": ?true/.test(built), `live: forks and builds ${p}`, built);
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
  fake?.stop(true);
}

console.log(failed ? `\n${failed} failed` : '\nAll proxy checks passed');
process.exit(failed ? 1 : 0);
