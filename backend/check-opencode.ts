// Self-check for backend/opencode.ts. No romdev or OpenCode needed; nothing is launched.
//   runtime\bun\bun.exe backend\check-opencode.ts
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECTS } from './common';
import { mergeConfig, opencodeApi, SERVER_NAME } from './opencode';

let failed = 0;
const check = (name: string, ok: boolean) => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
};
const throws = (f: () => unknown) => {
  try { f(); return false; } catch { return true; }
};

const url = 'http://127.0.0.1:4747/api/mcp/romdev?project=x';
const fresh = JSON.parse(mergeConfig(null, url).text);
check('new config shape', fresh.$schema === 'https://opencode.ai/config.json' && fresh.mcp.servers[SERVER_NAME].url === url
  && fresh.mcp.servers[SERVER_NAME].oauth === false && fresh.mcp.servers[SERVER_NAME].protocol === 'auto' && !fresh.mcp.servers[SERVER_NAME].headers);
const merged = JSON.parse(mergeConfig('// mine\n{ "model": "a//b", "mcp": { "servers": { "other": { "type": "local", "command": ["x"], }, }, }, }', url, true).text);
check('merge keeps other keys (JSONC input)', merged.model === 'a//b' && merged.mcp.servers.other.command[0] === 'x'
  && merged.mcp.servers[SERVER_NAME].headers['x-romdev-context'] === 'small');
check('unchanged config is not rewritten', !mergeConfig('// keep\n' + mergeConfig(null, url).text, url).changed);
check('small context can be removed', !JSON.parse(mergeConfig(mergeConfig(null, url, true).text, url, false).text).mcp.servers[SERVER_NAME].headers);
check('refuses unparsable file', throws(() => mergeConfig('{ nope', url)));
check('refuses unexpected shape', throws(() => mergeConfig('{ "mcp": [] }', url)));

const name = `zz-check-oc-${process.pid}`;
const dir = join(PROJECTS, name);
const calls: Record<string, unknown>[] = [];
const fake = async (_tool: string, args: Record<string, unknown>) => {
  calls.push(args);
  mkdirSync(String(args.path), { recursive: true });
  return { ok: true, text: 'ok' };
};
const post = async (action: string, body: unknown, call = fake) => {
  const req = new Request(`http://localhost/api/opencode/${action}`, { method: 'POST', body: JSON.stringify(body) });
  const res = (await opencodeApi(req, new URL(req.url), action, 4747, call))!;
  return { status: res.status, body: await res.json() };
};

try {
  check('rejects console', (await post('new', { name, system: 'genesis', genre: 'puzzle' })).status === 400);
  check('rejects genre', (await post('new', { name, system: 'nes', genre: '../x' })).status === 400);
  check('rejects path name', (await post('new', { name: '../evil', system: 'nes', genre: 'puzzle' })).status === 400 && calls.length === 0);

  const failedFork = await post('new', { name, system: 'gb', genre: 'puzzle' }, async (_t, a) => {
    mkdirSync(String(a.path), { recursive: true });
    return { ok: false, text: 'boom' };
  });
  check('failed fork leaves no folder', failedFork.status === 502 && !existsSync(dir));

  const made = await post('new', { name, system: 'gbc', genre: 'shmup', idea: 'bees' });
  check('new game', made.status === 200 && calls[0].example === 'gbc/shmup' && made.body.prompt.includes('bees') && made.body.prompt.includes('game.gbc'));
  check('project files written', JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')).toolchain === 'romdev'
    && existsSync(join(dir, 'AI_PROMPT.md')) && readFileSync(join(dir, 'opencode.jsonc'), 'utf8').includes(`?project=${name}`));
  check('no token in config', !/token|authorization/i.test(readFileSync(join(dir, 'opencode.jsonc'), 'utf8')));
  const other = await post('new', { name: `${name}-x`, system: 'nes', genre: 'adventure' });
  check('extra game type starts from the closest starter', other.status === 200 && calls.at(-1)!.example === 'nes/platformer' && other.body.prompt.includes('adventure game'));
  rmSync(`${dir}-x`, { recursive: true, force: true });
  check('never overwrites a project', (await post('new', { name, system: 'gbc', genre: 'shmup' })).status === 409);

  const statusUrl = new URL(`http://localhost/api/opencode/status?project=${name}`);
  const status = await (await opencodeApi(new Request(statusUrl), statusUrl, 'status', 4747))!.json();
  check('status', status.console === 'gbc' && status.configWritten === true && status.endpoint.endsWith(name));

  writeFileSync(join(dir, 'opencode.jsonc'), '{ broken');
  check('broken file is left alone', (await post('config', { project: name })).status === 409 && readFileSync(join(dir, 'opencode.jsonc'), 'utf8') === '{ broken');
  writeFileSync(join(dir, 'opencode.jsonc'), '// note\n{}');
  check('copy does not write', (await post('config', { project: name, write: false })).body.written === false && readFileSync(join(dir, 'opencode.jsonc'), 'utf8') === '// note\n{}');
  await post('config', { project: name });
  check('rewrite keeps a backup', readFileSync(join(dir, 'opencode.jsonc.bak'), 'utf8') === '// note\n{}');
  check('unknown route', await opencodeApi(new Request('http://localhost/x'), new URL('http://localhost/x'), 'nope', 4747) === null);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `${failed} failed` : 'All OpenCode checks passed');
process.exit(failed ? 1 : 0);
