// Access control for the server. Loopback works as before (session token header); any other
// client, possible only with --lan or HOST, must enter the PIN printed on the computer.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

export const HOSTNAME = process.env.HOST || (process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1');

const isLoopback = (a: string) => a === 'localhost' || a === '::1' || /^(::ffff:)?127\./.test(a);
const json = (body: unknown, status = 200, headers?: Record<string, string>) => Response.json(body, { status, headers });

// The first address goes into the QR code, so virtual and VPN adapters sort last and link-local is dropped.
const VIRTUAL = /vethernet|vmware|virtual|vbox|wsl|docker|hamachi|vpn|tailscale|loopback|bluetooth/i;
const lanAddresses = () =>
  Object.entries(networkInterfaces())
    .sort(([a], [b]) => Number(VIRTUAL.test(a)) - Number(VIRTUAL.test(b)))
    .flatMap(([, list]) => list ?? [])
    .filter((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
    .map((i) => i.address);

function newPin(): string {
  const v = new Uint32Array(1);
  do crypto.getRandomValues(v);
  while (v[0] >= 4_294_000_000); // no modulo bias
  return String(v[0] % 1_000_000).padStart(6, '0');
}

type Peer = { requestIP(req: Request): { address: string } | null };

export function createLan(opts: { port: number; token: string; stateFile: string; hostname?: string }) {
  const hostname = opts.hostname ?? HOSTNAME;
  const enabled = !isLoopback(hostname);
  const addresses = () => (hostname === '0.0.0.0' || hostname === '::' ? lanAddresses() : [hostname]);
  const urls = () => addresses().map((a) => `http://${a}:${opts.port}`);
  const localHosts = [`localhost:${opts.port}`, `127.0.0.1:${opts.port}`];

  // A restart from the app keeps the PIN and sessions, so paired phones reconnect. A fresh start does not.
  let secret: { pin: string; session: string } | undefined;
  if (existsSync(opts.stateFile)) {
    try { secret = JSON.parse(readFileSync(opts.stateFile, 'utf8')); } catch { /* regenerate */ }
    rmSync(opts.stateFile, { force: true });
  }
  const { pin, session } = secret?.pin && secret.session ? secret : { pin: newPin(), session: crypto.randomUUID() };

  // Wrong-PIN limit shared by all clients, so changing IP does not help an attacker.
  let recent: number[] = [];
  let total = 0;

  const isLocal = (server: Peer, req: Request) =>
    isLoopback(server.requestIP(req)?.address ?? '') && localHosts.includes(req.headers.get('host') ?? '');

  const hasSession = (req: Request) => {
    const bearer = req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
    const cookie = req.headers.get('cookie')?.match(/(?:^|;\s*)wt_session=([^;]+)/)?.[1];
    return bearer === session || (enabled && cookie === session);
  };

  async function login(req: Request): Promise<Response> {
    const now = Date.now();
    recent = recent.filter((t) => now - t < 5 * 60_000);
    if (total >= 100) return json({ error: 'Too many wrong PINs. Restart the server on the computer.' }, 429);
    if (recent.length >= 10) return json({ error: 'Too many wrong PINs. Wait 5 minutes.' }, 429);
    if (!(Number(req.headers.get('content-length')) <= 1024)) return json({ error: 'Bad request' }, 400);
    // Counted before the body is read, so parallel guesses cannot slip past the limit.
    recent.push(now);
    total++;
    const body = (await req.json().catch(() => null)) as { pin?: unknown } | null;
    if (body?.pin !== pin) return json({ error: 'Wrong PIN' }, 401);
    recent.pop();
    total--;
    return json({ ok: true, token: session }, 200, { 'set-cookie': `wt_session=${session}; HttpOnly; SameSite=Strict; Path=/` });
  }

  /** Returns a response when the request is finished here (rejected, or an auth route), else null. */
  async function handle(server: Peer, req: Request, url: URL): Promise<Response | null> {
    const host = req.headers.get('host') ?? '';
    // Host check blocks DNS rebinding.
    if (!localHosts.includes(host) && !(enabled && addresses().some((a) => host === `${a}:${opts.port}`)))
      return json({ error: 'Forbidden host' }, 403);

    const read = req.method === 'GET' || req.method === 'HEAD';
    // SameSite treats other ports on the same machine as same-site, so check the origin too.
    const origin = req.headers.get('origin');
    if ((!read || url.pathname === '/api/mcp/romdev') && origin && origin !== `http://${host}`) return json({ error: 'Forbidden origin' }, 403);

    const local = isLocal(server, req);
    // AI agents on this PC post to the MCP proxy without the page's token. A browser page cannot: any
    // cross-origin POST carries an Origin header, and foreign origins were rejected above.
    const agent = url.pathname === '/api/mcp/romdev' && (!origin || origin === `http://${host}`);
    const authed = hasSession(req) || (local && (read || agent || req.headers.get('x-wt-token') === opts.token));
    let path: string;
    try { path = decodeURIComponent(url.pathname); } catch { return json({ error: 'Bad path' }, 400); }

    if (enabled && url.pathname === '/api/auth' && req.method === 'POST') return login(req);
    if (url.pathname === '/api/health' && !authed) return json({ ok: true, authRequired: true });
    // Matched on both forms: the server routes /api/ on the raw path and files on the decoded one.
    const guarded = url.pathname.startsWith('/api/') || /^\/+(api|builds)(\/|$)/i.test(path);
    if (!authed && (guarded || !read)) return json({ error: enabled && !local ? 'Enter the PIN to connect' : 'Missing or wrong session token' }, 401);
    if (url.pathname === '/api/lan' && read) return json(enabled ? { enabled, urls: urls(), ...(local && { pin }) } : { enabled });
    return null;
  }

  return {
    enabled,
    handle,
    /** Only these clients may be given the session token inside index.html. */
    isLocal,
    keepForRestart: () => { if (enabled) writeFileSync(opts.stateFile, JSON.stringify({ pin, session })); },
    banner: () =>
      enabled
        ? [`LAN mode. Phone address: ${urls().join('  ') || '(no network found)'}`, `PIN: ${pin}`, 'If Windows Firewall asks about bun.exe, allow it on private networks only.']
        : [],
  };
}
