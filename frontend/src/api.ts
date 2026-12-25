export { CLASSIC, isClassic, PLATFORMS, ROM_EXT, SYSTEMS } from '../../shared/platforms';
export type { ClassicSystem, Group, System, ToolId } from '../../shared/platforms';
import type { System, ToolId } from '../../shared/platforms';

export const GROUPS = ['8/16-bit', 'Handhelds', '3D & Modern'] as const;
/** The setup.bat switch that installs each toolchain. */
export const SETUP_FLAG: Record<ToolId, string> = {
  nes: 'NES', snes: 'SNES', gb: 'GB', gbdk: 'GBDK', gba: 'GBA', n64: 'N64', nds: 'NDS', vb: 'VB',
  '3ds': '3DS', gc: 'GC', wii: 'Wii', wiiu: 'WiiU', switch: 'Switch',
};

export type Project = { name: string; system: System };
export type FileInfo = { name: string; size: number; mtime: number };
export type Health = { authRequired?: boolean; uptime: number; pid: number; toolchains: Record<ToolId | 'decompiler', boolean>; active: Record<string, number> };
/** A file the build produced for download. `sha256` is hex. */
export type Artifact = { name: string; size: number; sha256: string };
export type Launcher = { allowed: boolean; emulators: Partial<Record<System, string>> };
export type Region = { region: string; used: number; size: number };
export type RomHeader = { system: System; fields: Record<string, string | number | boolean> };
export type LogLine = { text: string; stream: 'out' | 'err' | 'cmd' };

const token = document.querySelector<HTMLMetaElement>('meta[name="wt-token"]')?.content ?? '';

export async function api<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/${path}`, { ...init, headers: { 'x-wt-token': token, ...init.headers } });
  const body = await res.json().catch(() => ({ error: res.statusText }));
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body as T;
}

export const post = <T = unknown>(path: string, body: unknown = {}) =>
  api<T>(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

export const fileUrl = (project: string, file: string) =>
  `projects/${encodeURIComponent(project)}/file?path=${encodeURIComponent(file)}`;

export async function readFile(project: string, file: string): Promise<Uint8Array> {
  const res = await fetch(`/api/${fileUrl(project, file)}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Could not read ${file}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** A text file with the version it was read at, so saving can detect outside edits. */
export async function readDoc(project: string, file: string): Promise<{ text: string; mtime: string }> {
  const res = await fetch(`/api/${fileUrl(project, file)}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Could not read ${file}`);
  return { text: await res.text(), mtime: res.headers.get('x-wt-mtime') ?? '' };
}

/** POSTs and consumes the server's NDJSON stream; resolves with the final "done" payload. */
export async function stream<T>(path: string, body: BodyInit, onLog: (l: LogLine) => void): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method: 'POST',
    body,
    headers: { 'x-wt-token': token, ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}) },
  });
  if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? res.statusText);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const lines = (rest + value).split('\n');
    rest = lines.pop()!;
    for (const line of lines) {
      const msg = JSON.parse(line);
      if (msg.type === 'log') onLog({ text: msg.line, stream: msg.stream });
      else if (msg.type === 'error') throw new Error(msg.message);
      else return msg as T;
    }
  }
  throw new Error('The server closed the connection before finishing');
}
