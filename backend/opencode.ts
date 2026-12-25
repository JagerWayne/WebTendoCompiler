// OpenCode integration: per-project opencode.jsonc, "new game" from a romdev example, and launching the CLI.
// The caller (server.ts) handles auth and must allow /launch from this PC only.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PROJECTS, ROM_EXT, safeJoin, type System } from './common';
import { CONSOLES, GENRES, type Genre, type NewGame, type OpencodeConfig, type OpencodeStatus } from './romdev/types';

export const SERVER_NAME = 'webtendo-romdev';
// The only prompt that reaches a command line. The user's text stays in the file.
const LAUNCH_PROMPT = 'Read AI_PROMPT.md and follow it.';
const SCHEMA = 'https://opencode.ai/config.json';

type Call = (name: string, args: Record<string, unknown>) => Promise<{ ok: boolean; text: string }>;
const romdevCall: Call = async (name, args) => (await import('./romdev/manager')).callTool(name, args);

const json = (body: unknown, status = 200) => Response.json(body, { status });
const fail = (error: string, status = 400) => json({ error }, status);
class HttpError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

function projectDir(name: unknown, mustExist = true): string {
  if (typeof name !== 'string' || /[\\/]/.test(name)) throw new HttpError('Invalid project name', 400);
  const dir = safeJoin(PROJECTS, name);
  if (mustExist && !existsSync(dir)) throw new HttpError('No such project', 404);
  return dir;
}

function consoleOf(dir: string): System | undefined {
  try {
    const { system } = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'));
    return CONSOLES.includes(system) ? system : undefined;
  } catch {
    return undefined;
  }
}

export const endpoint = (appPort: number, project?: string) =>
  `http://127.0.0.1:${appPort}/api/mcp/romdev${project ? `?project=${encodeURIComponent(project)}` : ''}`;

type Json = Record<string, any>;
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

/** Adds or replaces our server entry and keeps everything else. Throws rather than discard a file it cannot read. */
export function mergeConfig(existing: string | null, url: string, smallContext?: boolean): { text: string; changed: boolean } {
  let config: unknown = {};
  if (existing?.trim()) {
    try {
      config = Bun.JSONC.parse(existing);
    } catch {
      throw new HttpError('opencode.jsonc does not parse, so it was left unchanged. Fix or remove it, then try again.', 409);
    }
  }
  const mcp = isObject(config) ? config.mcp ?? {} : null;
  const servers = isObject(mcp) ? mcp.servers ?? {} : null;
  if (!isObject(config) || !isObject(mcp) || !isObject(servers))
    throw new HttpError('opencode.jsonc has an unexpected shape, so it was left unchanged.', 409);

  const headers: Json = { ...(servers[SERVER_NAME]?.headers ?? {}) };
  if (smallContext === true) headers['x-romdev-context'] = 'small';
  if (smallContext === false) delete headers['x-romdev-context'];
  const entry = { type: 'remote', url, oauth: false, protocol: 'auto', ...(Object.keys(headers).length && { headers }) };

  const next = { $schema: SCHEMA, ...config, mcp: { ...mcp, servers: { ...servers, [SERVER_NAME]: entry } } };
  if (existing?.trim() && Bun.deepEquals(next, config)) return { text: existing, changed: false };
  return { text: JSON.stringify(next, null, 2) + '\n', changed: true };
}

function writeConfig(dir: string, url: string, smallContext: boolean | undefined, write: boolean): OpencodeConfig {
  const path = join(dir, 'opencode.jsonc');
  const existing = existsSync(path) ? readFileSync(path, 'utf8') : null;
  const { text, changed } = mergeConfig(existing, url, smallContext);
  if (write && changed) {
    // Rewriting drops comments, so keep the previous file.
    if (existing?.trim()) writeFileSync(path + '.bak', existing);
    writeFileSync(path, text);
  }
  return { text, path, written: write };
}

function hasConfig(dir: string): boolean {
  try {
    return !!(Bun.JSONC.parse(readFileSync(join(dir, 'opencode.jsonc'), 'utf8')) as Json)?.mcp?.servers?.[SERVER_NAME];
  } catch {
    return false;
  }
}

/** The opencode executable. npm installs put a .cmd shim on PATH; the real .exe sits under node_modules beside it. */
export function findCli(): string | null {
  const appdata = process.env.APPDATA ? join(process.env.APPDATA, 'npm') : '';
  const found = Bun.which('opencode') ?? (appdata ? Bun.which('opencode', { PATH: appdata }) : null);
  if (!found) return null;
  if (/\.exe$/i.test(found)) return found;
  return ['@opencode/cli', 'opencode-ai']
    .map((pkg) => join(dirname(found), 'node_modules', pkg, 'bin', 'opencode.exe'))
    .find(existsSync) ?? null;
}

function launch(cli: string, cwd: string) {
  // `start` needs cmd. Every argument is a constant or the detected path; reject paths cmd would reinterpret.
  if (/[&|<>^%"!]/.test(cli)) throw new HttpError(`OpenCode is installed in a folder this app cannot launch from. Run it yourself in ${cwd}`, 500);
  Bun.spawn(['cmd', '/d', '/c', 'start', '', cli, '--prompt', LAUNCH_PROMPT], { cwd, stdio: ['ignore', 'ignore', 'ignore'] }).unref();
}

export function buildPrompt(o: { name: string; system: System; genre: string; idea: string; dir: string }): string {
  const dir = o.dir.replaceAll('\\', '/');
  return `# ${o.name}: a ${o.system.toUpperCase()} ${o.genre} game

This folder already holds a working ${o.system} ${GENRES[o.genre as Genre]} starter. Turn it into the ${o.genre} game described below.

## The game
${o.idea || `An original ${o.genre}. Use your own characters, art, levels and music.`}

## Rules
- Work only in this folder: ${dir}
- Edit the existing files and keep the existing entry file. Do not start over from a blank file or fork another example here.
- Target console: ${o.system}. Read MENTAL_MODEL.md and TROUBLESHOOTING.md first if they exist.
- Build with the ${SERVER_NAME} MCP \`build\` tool:
  \`{"output":"run","platform":"${o.system}","path":"${dir}","outputPath":"${dir}/game.${ROM_EXT[o.system]}"}\`
- When a build fails, fix the entries in \`issues[]\` first. Check the screen with the MCP tools before saying it works.
- WebTendoCompiler shows your file changes and plays game.${ROM_EXT[o.system]}, so keep that output path.
`;
}

const creating = new Set<string>();

async function newGame(body: Json, appPort: number, call: Call): Promise<NewGame> {
  const { name, system, genre, idea = '' } = body;
  if (!CONSOLES.includes(system)) throw new HttpError('Choose NES, SNES, GB, GBC, GBA, N64 or DS', 400);
  if (!Object.hasOwn(GENRES, genre)) throw new HttpError('Unknown genre', 400);
  if (typeof idea !== 'string' || idea.length > 4000) throw new HttpError('The idea must be text of at most 4000 characters', 400);
  const dir = projectDir(name, false);
  const key = dir.toLowerCase();
  if (existsSync(dir) || creating.has(key)) throw new HttpError(`A project named ${name} already exists`, 409);
  creating.add(key);
  try {
    mkdirSync(PROJECTS, { recursive: true });
    const fork = await call('examples', { op: 'fork', example: `${system}/${GENRES[genre as Genre]}`, name, path: dir.replaceAll('\\', '/') });
    if (!fork.ok || !existsSync(dir)) {
      // It did not exist before this request, so a half-made copy is ours to remove.
      rmSync(dir, { recursive: true, force: true });
      throw new HttpError(`romdev could not create the game: ${fork.text.slice(0, 500)}`, 502);
    }
    const prompt = buildPrompt({ name, system, genre, idea: idea.trim(), dir });
    writeFileSync(join(dir, 'project.json'), JSON.stringify({ system, toolchain: 'romdev' }, null, 2));
    writeFileSync(join(dir, 'AI_PROMPT.md'), prompt);
    writeConfig(dir, endpoint(appPort, name), undefined, true);
    return { project: name, promptFile: 'AI_PROMPT.md', prompt };
  } finally {
    creating.delete(key);
  }
}

/** Handles /api/opencode/<action>; null when the route is not one of these. */
export async function opencodeApi(req: Request, url: URL, action: string, appPort: number, call: Call = romdevCall): Promise<Response | null> {
  try {
    if (action === 'status' && req.method === 'GET') {
      const project = url.searchParams.get('project') || undefined;
      const dir = project ? projectDir(project) : undefined;
      const status: OpencodeStatus = {
        cli: findCli(),
        endpoint: endpoint(appPort, project),
        console: dir ? consoleOf(dir) : undefined,
        configWritten: !!dir && hasConfig(dir),
      };
      return json(status);
    }
    if (req.method !== 'POST' || !['config', 'new', 'launch'].includes(action)) return null;
    const body = await req.json().catch(() => null);
    if (!isObject(body)) return fail('Send a JSON object');
    if (action === 'new') return json(await newGame(body, appPort, call));

    const dir = projectDir(body.project);
    const at = endpoint(appPort, body.project);
    if (action === 'config')
      return json(writeConfig(dir, at, typeof body.smallContext === 'boolean' ? body.smallContext : undefined, body.write !== false));

    const cli = findCli();
    if (!cli) return fail('OpenCode was not found on this PC. Install it from https://opencode.ai, then try again.', 404);
    writeConfig(dir, at, undefined, true); // the port may have changed since it was written
    if (!existsSync(join(dir, 'AI_PROMPT.md')))
      writeFileSync(join(dir, 'AI_PROMPT.md'), `# ${body.project}\n\nThis is a ${consoleOf(dir) ?? 'retro console'} game project. Look through the files, then ask what to work on. Build with the ${SERVER_NAME} MCP tools.\n`);
    launch(cli, dir);
    return json({ ok: true });
  } catch (e) {
    return fail((e as Error).message, e instanceof HttpError ? e.status : 500);
  }
}
