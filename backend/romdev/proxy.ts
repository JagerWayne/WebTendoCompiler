// The only way the app lets an agent reach romdev: an allowlist in front of its /mcp route.
// Every call is checked before it is forwarded: the consoles in CONSOLES, paths inside projects/, no host code execution.
// Auth is lan.ts's job; romdev's other routes (/tool, /log, docs) are deliberately not proxied.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { PROJECTS, safeJoin, type System } from '../common';
import { currentPort } from './manager';
import { CONSOLES } from './types';

const upstream = () => `http://127.0.0.1:${currentPort()}/mcp`;
const MAX_BODY = 32 << 20;

// Unknown tools are denied, so a romdev update cannot add a way around these checks.
// Left out: decomp (runs make and build commands), wasm and pack (non-console carts).
const TOOLS = new Set(
  ('catalog build playtest platform loadMedia host frame input state memory symbols disasm background tiles cheats files encodeAudio ' +
    'audioDebug videoDebug romPatch assembleSnippet cart text importArt encodeArt palette sprites examples runUntil breakpoint cpu watch ' +
    'recordSession regression feedback').split(' '),
);
const DENIED_OPS: Record<string, string[]> = {
  input: ['policy'], // runs caller-written JavaScript; node:vm is not a sandbox
  frame: ['verifyRecompile', 'fuzzRecompile', 'cycles'], // load wasm / sync32 carts
  cheats: ['mashup', 'widescreen', 'mod'], // build images for other consoles
};
const DENIED_ARGS: Record<string, string[]> = {
  // Active Bezel packages are executable companions; wasmcart and DOS are not consoles here.
  loadMedia: ['useActiveBezel', 'activeBezelPath', 'activeBezelConfig', 'activeBezelForce', 'activeBezelRenderer', 'dosFiles', 'firstCommand'],
  frame: ['cart'],
};

/** Ids romdev knows besides ours. Only used to tidy listings and spot foreign ids; calls are judged by the allowlist. */
const FOREIGN = new Set(
  'atari2600 atari7800 atari5200 atari800 lynx sms gg genesis megadrive md c64 pce msx msx2 gametank pico8 pico-8 sync32 ps1 psx ps2 psp dreamcast dc saturn dos amiga mac wasm wasmcart'.split(' '),
);
const PLATFORM_KEYS = new Set(['platform', 'targetPlatform', 'sourcePlatform', 'asPlatform']);
const CORES = new Set(['fceumm', 'snes9x', 'bsnes', 'gambatte', 'mgba', 'parallel_n64', 'melonds']);
const AUDIO_TARGETS = new Set(['famitone', 'brr', 'spc', 'maxmod', 'gb', 'gbc']);
// Which console a ROM file is for; gb and gbc share a core and each loads the other's extension.
const ROM_FOR: Record<string, System[]> = { nes: ['nes'], sfc: ['snes'], smc: ['snes'], gb: ['gb', 'gbc'], gbc: ['gb', 'gbc'], gba: ['gba'], z64: ['n64'], n64: ['n64'], v64: ['n64'], nds: ['nds'] };
const FOREIGN_EXT = /\.(md|gen|smd|sms|gg|a26|a52|a78|iso|cue|chd|pbp|cdi|gdi|p8|p8\.png|d64|t64|crt|prg|pce|lnx|mx1|mx2|gtr|s32|wasm|wasc)$/i;
const ROM_TOOLS = new Set(['loadMedia', 'disasm', 'cart', 'romPatch', 'tiles', 'memory', 'symbols', 'text', 'importArt', 'frame']);
const ROM_KEYS = /^(path|romPath|sourceRom|reference|input|output)$/;

// File contents and free text: never read as paths.
const CONTENT = new Set(
  'code source sources includes asmIncludes binaryIncludes data crt0 linkerConfig text texts content base64 pcmBase64 wavBase64 vgmBase64 moduleBase64 pngBase64 newBase64 hex newHex dataHex rawHex body title notes desc symbolsText dbg map query knownStrings fontMap label rationale alphabet pattern'.split(' '),
);
const isPathKey = (tool: string, k: string) =>
  /^(path|dir|sidecar|firmware|sourceRom|reference)$|(Path|Paths|Dir|Dirs)$/.test(k) ||
  (tool === 'frame' && k === 'map') ||
  ((tool === 'romPatch' || tool === 'cheats') && (k === 'output' || k === 'input'));

class Denied extends Error {}
const deny = (message: string): never => {
  throw new Denied(`WebTendoCompiler: ${message}`);
};

type Lock = { system: System; dir: string } | undefined;

function lockFor(name: string | null): Lock {
  if (name === null) return undefined;
  try {
    if (name.includes('/')) throw new Error();
    const dir = safeJoin(PROJECTS, name);
    const { system } = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'));
    if (!CONSOLES.includes(system)) throw new Error();
    return { system, dir };
  } catch {
    return deny(`no usable project named "${name}"`);
  }
}

/** Follows links in the part of the path that exists. */
function real(path: string): string {
  let head = resolve(path);
  const tail: string[] = [];
  while (!existsSync(head) && dirname(head) !== head) {
    tail.unshift(basename(head));
    head = dirname(head);
  }
  return join(realpathSync(head), ...tail);
}

function confine(value: string, lock: Lock) {
  const root = lock?.dir ?? PROJECTS;
  const no = () => deny(`paths must be absolute and inside ${root} (got "${value.slice(0, 200)}")`);
  // Drive-letter paths only: no UNC, device or relative paths, alternate streams, or trailing dots/spaces.
  if (!/^[a-z]:[\\/]/i.test(value) || value.indexOf(':', 2) !== -1) no();
  if (value.split(/[\\/]/).some((s) => s !== '.' && s !== '..' && /[. ]$/.test(s))) no();
  const full = real(value).toLowerCase();
  const base = real(root).toLowerCase();
  if (full !== base && !full.startsWith(base + sep)) no();
}

function checkPlatform(value: unknown, lock: Lock) {
  if (!CONSOLES.includes(value as System)) deny(`platform "${String(value).slice(0, 40)}" is not supported. Use one of: ${CONSOLES.join(', ')}.`);
  if (lock && value !== lock.system) deny(`this project is locked to ${lock.system}; "${value}" is not allowed.`);
}

/** Checks every value at any depth. `inPath` is true under a key that names files. */
function walk(tool: string, key: string, value: unknown, lock: Lock, inPath: boolean, depth = 0): void {
  if (depth > 12) deny('arguments are nested too deeply');
  if (value === null || value === undefined) return;
  if (PLATFORM_KEYS.has(key)) {
    if (tool === 'platform' && value === 'romhacking') return; // the reverse-engineering playbook
    return checkPlatform(value, lock);
  }
  if ((key === 'core' || key === 'referenceCore') && !CORES.has(value as string)) deny(`core "${String(value).slice(0, 40)}" is not allowed`);
  if (CONTENT.has(key)) {
    // Contents are free, but virtual file names become real temp files.
    if (typeof value === 'object' && !Array.isArray(value))
      for (const name of Object.keys(value as object)) if (/(^|[\\/])\.\.([\\/]|$)|^[\\/~]|:/.test(name)) deny(`bad file name "${name.slice(0, 80)}"`);
    return;
  }
  if (Array.isArray(value)) return value.forEach((v) => walk(tool, key, v, lock, inPath, depth + 1));
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as object)) walk(tool, k, v, lock, inPath || isPathKey(tool, k), depth + 1);
    return;
  }
  if (typeof value !== 'string' || value === '') return;

  // romdev may parse JSON passed as a string, so look inside it too.
  if (/^\s*[[{]/.test(value)) {
    let parsed: unknown;
    try { parsed = JSON.parse(value); } catch { /* ordinary string */ }
    if (parsed !== undefined) return walk(tool, key, parsed, lock, inPath, depth + 1);
  }
  if ((key === 'options' || key === 'linkOptions') && /[\\/]|^@/.test(value)) deny(`toolchain options cannot name files (got "${value.slice(0, 80)}")`);
  if (/(^|[\\/=])\.\.([\\/]|$)/.test(value)) deny(`".." is not allowed in "${key}"`);
  if (inPath) {
    confine(value, lock);
    const romKey = ROM_TOOLS.has(tool) && ROM_KEYS.test(key);
    const ext = /\.([a-z0-9]+)$/i.exec(value)?.[1]?.toLowerCase() ?? '';
    if (romKey && FOREIGN_EXT.test(value)) deny(`.${ext} files are not for a supported console`);
    if (romKey && ROM_FOR[ext] && lock && !ROM_FOR[ext].includes(lock.system)) deny(`.${ext} ROMs do not match this ${lock.system} project`);
    if ((tool === 'loadMedia' && key === 'path') || /^(romPath|sourceRom)$/.test(key)) {
      if (!ROM_FOR[ext]) deny(`"${basename(value)}" is not a ROM for a supported console (${CONSOLES.join(', ')})`);
    }
  } else if (/^([\\/~]|[a-z]:[\\/])/i.test(value)) confine(value, lock);
  else if (/[a-z]:[\\/]|[=\s"']~?[\\/]/i.test(value) && key !== 'name' && key !== 'file') deny(`"${key}" contains a file path`);
}

function checkCall(name: unknown, args: Record<string, unknown>, lock: Lock) {
  if (typeof name !== 'string' || !TOOLS.has(name)) deny(`tool "${String(name).slice(0, 60)}" is not available`);
  const tool = name as string;
  if (DENIED_OPS[tool]?.includes(args.op as string)) deny(`${tool} op "${args.op}" is not available`);
  for (const k of DENIED_ARGS[tool] ?? []) if (args[k] !== undefined && args[k] !== false) deny(`${tool} argument "${k}" is not available`);
  if (tool === 'disasm' && args.target === 'recompile') deny('disasm target "recompile" is not available');
  if (tool === 'encodeAudio' && !AUDIO_TARGETS.has(args.target as string)) deny(`audio target "${args.target}" is for an unsupported console`);
  // Without these, romdev would pick a console itself.
  if (tool === 'loadMedia' && args.platform === undefined) deny('loadMedia needs "platform"');
  if (tool === 'build' && args.platform === undefined) deny('build needs "platform"');

  if (tool === 'examples') {
    let id = false;
    for (const k of ['example', 'template']) {
      const v = args[k];
      if (v === undefined) continue;
      const m = typeof v === 'string' ? /^(?:([a-z0-9-]+)\/)?[a-z0-9_-]+$/i.exec(v) : null;
      if (!m) deny(`bad ${k} id`);
      if (m![1]) {
        checkPlatform(m![1], lock);
        id = true;
      }
    }
    if (args.op !== 'list' && args.platform === undefined && !id) deny(`examples op "${args.op}" needs "platform" or a "<console>/<name>" example`);
    if (typeof args.file === 'string' && /^([\\/~]|[a-z]:)/i.test(args.file)) deny('"file" must be a file inside the example');
  }
  walk(tool, '', args, lock, false);
}

/** Drops other consoles from a listing: ids, entries naming a foreign platform, and keys named after one. */
function tidy(value: unknown): unknown {
  const foreign = (v: unknown): boolean => {
    if (typeof v === 'string') return FOREIGN.has(v) || FOREIGN.has(v.split('/')[0]) && v.includes('/') && !v.includes(' ');
    const o = v as { platform?: unknown; id?: unknown; example?: unknown } | null;
    return !!o && typeof o === 'object' && (FOREIGN.has(o.platform as string) || [o.id, o.example].some((s) => typeof s === 'string' && foreign(s)));
  };
  if (Array.isArray(value)) return value.filter((v) => !foreign(v)).map(tidy);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).filter(([k, v]) => !FOREIGN.has(k) && !(v && typeof v === 'object' && !Array.isArray(v) && foreign(v))).map(([k, v]) => [k, tidy(v)]));
  return value;
}

function tidyText(text: string): string {
  try { return JSON.stringify(tidy(JSON.parse(text))); } catch { return text; }
}

type Message = { jsonrpc?: string; id?: unknown; method?: unknown; params?: { name?: unknown; arguments?: unknown }; result?: any };

/** Rewrites the replies to the listing requests; everything else passes unchanged. */
function filterReply(msg: Message, listings: Map<unknown, string>): Message {
  const kind = listings.get(msg?.id);
  if (!kind || !msg.result) return msg;
  if (kind === 'tools/list' && Array.isArray(msg.result.tools)) {
    msg.result.tools = msg.result.tools.filter((t: any) => TOOLS.has(t.name));
    for (const t of msg.result.tools)
      for (const [k, p] of Object.entries<any>(t.inputSchema?.properties ?? {}))
        if (PLATFORM_KEYS.has(k) && Array.isArray(p.enum)) p.enum = p.enum.filter((v: string) => !FOREIGN.has(v));
  } else if (kind === 'call') {
    for (const c of msg.result.content ?? []) if (c.type === 'text') c.text = tidyText(c.text);
    if (msg.result.structuredContent) msg.result.structuredContent = tidy(msg.result.structuredContent);
  }
  return msg;
}

const filterJson = (text: string, listings: Map<unknown, string>) => {
  try {
    const v = JSON.parse(text);
    return JSON.stringify(Array.isArray(v) ? v.map((m) => filterReply(m, listings)) : filterReply(v, listings));
  } catch {
    return text;
  }
};

/** Line-by-line over an event stream, so events still arrive as they are sent. */
function filterSse(listings: Map<unknown, string>) {
  let rest = '';
  const line = (l: string) => (l.startsWith('data:') ? `data: ${filterJson(l.slice(5).trim(), listings)}` : l);
  return new TransformStream<string, string>({
    transform(chunk, out) {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      for (const l of lines) out.enqueue(line(l.replace(/\r$/, '')) + '\n');
    },
    flush(out) {
      if (rest) out.enqueue(line(rest));
    },
  });
}

const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

const FORWARD = /^(content-type|accept|last-event-id|mcp-.*|x-romdev-context|x-romdev-session)$/i;

export async function mcpProxy(req: Request, url: URL): Promise<Response> {
  const origin = req.headers.get('origin');
  if (origin && origin !== `http://${req.headers.get('host')}`) return Response.json(rpcError(null, -32600, 'Forbidden origin'), { status: 403 });
  if (!['GET', 'POST', 'DELETE'].includes(req.method)) return new Response(null, { status: 405, headers: { allow: 'GET, POST, DELETE' } });

  const listings = new Map<unknown, string>();
  let body: string | undefined;
  if (req.method === 'POST') {
    const raw = await req.text();
    let parsed: unknown;
    try {
      if (raw.length > MAX_BODY) throw new Error();
      parsed = JSON.parse(raw);
    } catch {
      return Response.json(rpcError(null, -32700, 'Parse error'), { status: 400 });
    }
    const messages = (Array.isArray(parsed) ? parsed : [parsed]) as Message[];
    const errors = new Map<Message, ReturnType<typeof rpcError>>();
    for (const m of messages) {
      try {
        if (!m || typeof m !== 'object') deny('not a JSON-RPC message');
        if (m.method === undefined) continue; // the client answering a server request
        const method = String(m.method);
        if (method === 'tools/call') {
          const args = m.params?.arguments ?? {};
          if (typeof args !== 'object' || Array.isArray(args)) deny('arguments must be an object');
          const lock = lockFor(url.searchParams.get('project'));
          checkCall(m.params?.name, args as Record<string, unknown>, lock);
          if (['platform', 'examples', 'catalog'].includes(m.params!.name as string)) listings.set(m.id, 'call');
        } else if (method === 'tools/list') listings.set(m.id, 'tools/list');
        else if (!/^(initialize|ping|logging\/setLevel|notifications\/.*)$/.test(method)) deny(`method "${method.slice(0, 60)}" is not available`);
      } catch (e) {
        const message = e instanceof Denied ? e.message : 'WebTendoCompiler: the request could not be checked';
        errors.set(m, rpcError(m?.id, e instanceof Denied ? -32602 : -32603, message));
      }
    }
    if (errors.size) {
      // Nothing is forwarded when any part of a batch is refused.
      const replies = messages.filter((m) => m?.id !== undefined || errors.has(m)).map((m) => errors.get(m) ?? rpcError(m.id, -32600, 'WebTendoCompiler: not sent, another request in this batch was refused'));
      return Response.json(Array.isArray(parsed) ? replies : replies[0]);
    }
    body = JSON.stringify(parsed); // what was checked is exactly what is sent
  }

  const headers = new Headers([...req.headers].filter(([k]) => FORWARD.test(k)));
  let up: Response;
  try {
    up = await fetch(upstream(), { method: req.method, headers, body, signal: req.signal, redirect: 'manual' });
  } catch {
    return Response.json(rpcError(null, -32000, 'romdev is not running. Start it from the AI panel.'), { status: 503 });
  }

  const out = new Headers(up.headers);
  for (const h of ['content-length', 'content-encoding', 'transfer-encoding', 'connection']) out.delete(h);
  const type = out.get('content-type') ?? '';
  let stream: ReadableStream | string | null = up.body;
  if (listings.size && up.body) {
    if (type.includes('text/event-stream'))
      stream = up.body.pipeThrough(new TextDecoderStream()).pipeThrough(filterSse(listings)).pipeThrough(new TextEncoderStream());
    else if (type.includes('json')) stream = filterJson(await up.text(), listings);
  }
  return new Response(stream, { status: up.status, headers: out });
}
