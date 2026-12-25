// Module level, so a download keeps running and reporting while the panel is unmounted.
import { useSyncExternalStore } from 'react';
import type { CheatEntry } from '../../../../shared/cheatTypes';
import { api, type System } from '../../api';
import { readProgress, type Progress } from './ndjson';

export type Found = { console: System; title: string; region: string; path: string };
export type DbStatus = { installed: boolean; updatedAt?: string | number; counts: Record<string, number>; bytes: number };
export type CheatFile = { title: string; entries: CheatEntry[]; skipped: number };

export const loadFile = (f: Found) => api<CheatFile>(`cheats/file?${new URLSearchParams({ console: f.console, path: f.path })}`);

type State = {
  /** Bumped whenever the database changes on disk, so views query again. */
  version: number;
  progress: Progress | null;
  running: boolean;
  error: string;
};

let state: State = { version: 0, progress: null, running: false, error: '' };
let abort: AbortController | null = null;
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};

export const useLibrary = () =>
  useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => state);

export async function download(force: boolean) {
  if (state.running) return;
  const controller = (abort = new AbortController());
  set({ running: true, progress: null, error: '' });
  try {
    const token = document.querySelector<HTMLMetaElement>('meta[name="wt-token"]')?.content ?? '';
    const res = await fetch('/api/cheats/download', {
      method: 'POST',
      body: JSON.stringify({ force }),
      headers: { 'x-wt-token': token, 'content-type': 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? res.statusText);
    await readProgress(res.body, (progress) => set({ progress }));
  } catch (e) {
    if (!controller.signal.aborted) set({ error: (e as Error).message });
  } finally {
    set({ running: false, progress: null, version: state.version + 1 });
  }
}

export const cancelDownload = () => abort?.abort();

export async function remove() {
  set({ error: '' });
  try {
    await api('cheats', { method: 'DELETE' });
  } catch (e) {
    set({ error: (e as Error).message });
  }
  set({ version: state.version + 1 });
}
