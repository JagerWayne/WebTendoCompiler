// Cheat list and search state. It lives outside React because the panel unmounts when tabs switch.
import { useSyncExternalStore } from 'react';
import type { CheatEntry, RegionId } from '../../../shared/cheatTypes';
import { api, fileUrl, readFile, type FileInfo, type ClassicSystem } from '../api';
import { validCheats } from '../components/cheats/values';
import { engine } from './engine';
import { scanner } from './scanner';
import type { Compare, ScanStatus, ScanType } from './types';

export type Search = {
  input: string;
  hexMode: boolean;
  type: ScanType;
  compare: Compare;
  /** null means every RAM region. */
  regions: RegionId[] | null;
  status: ScanStatus | null;
  /** Bumped after every pass so the result table reloads. */
  revision: number;
  busy: boolean;
  error: string;
  poke: string;
  scrollTop: number;
};

type State = { cheats: CheatEntry[]; loading: boolean; loadError: string; saveError: string; search: Search };

const freshSearch = (): Search => ({
  input: '', hexMode: false, type: { width: 8, signed: false, bigEndian: false }, compare: 'exact',
  regions: null, status: null, revision: 0, busy: false, error: '', poke: '', scrollTop: 0,
});

let state: State = { cheats: [], loading: false, loadError: '', saveError: '', search: freshSearch() };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
export const setSearch = (patch: Partial<Search>) => set({ search: { ...state.search, ...patch } });
export const useCheatStore = () =>
  useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => state);

export const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

// ---- persistence ----
type Owner = { key: string; storage: string; project?: string; fileReady: boolean };
let owner: Owner | null = null;
let saving: Promise<unknown> = Promise.resolve();

type Local = { list: CheatEntry[]; unsaved: boolean };
function readLocal(o: Owner): Local | null {
  try {
    const data = JSON.parse(localStorage.getItem(o.storage) ?? 'null');
    const list = validCheats(data?.list);
    return list && { list, unsaved: !!data.unsaved };
  } catch {
    return null;
  }
}
function writeLocal(o: Owner, list: CheatEntry[], unsaved: boolean) {
  try {
    localStorage.setItem(o.storage, JSON.stringify({ list, unsaved }));
  } catch {
    set({ saveError: 'This browser could not store the cheat list.' });
  }
}

function persist(o: Owner, list: CheatEntry[]) {
  writeLocal(o, list, !!o.project);
  // Until the project file has been read, writing it could replace a list we never saw.
  if (!o.project || !o.fileReady) return;
  const project = o.project;
  // Chained so that an older list can never land after a newer one.
  saving = saving.then(async () => {
    try {
      await api(fileUrl(project, 'cheats.json'), { method: 'PUT', body: JSON.stringify(list, null, 2) });
      if (owner === o && state.cheats === list) writeLocal(o, list, false);
      if (owner === o) set({ saveError: '' });
    } catch (e) {
      if (owner === o) set({ saveError: `Not saved to the project (kept in this browser): ${(e as Error).message}` });
    }
  });
}

function apply(list: CheatEntry[]) {
  set({ cheats: list });
  engine.setCheats(list);
}

export function updateCheats(change: (list: CheatEntry[]) => CheatEntry[]) {
  apply(change(state.cheats));
  if (owner) persist(owner, state.cheats);
}
/** Appends entries from a file or the library, skipping ones already in the list. */
export const importCheats = (entries: CheatEntry[]) =>
  updateCheats((list) => {
    const same = (a: CheatEntry, b: CheatEntry) => a.code === b.code && a.address === b.address && a.value === b.value;
    return [...list, ...entries.filter((e) => !list.some((c) => same(c, e))).map((e) => ({ ...e, id: newId() }))];
  });

export const patchCheat = (id: string, patch: Partial<CheatEntry>) =>
  updateCheats((list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)));

async function load(o: Owner) {
  set({ loading: true, loadError: '' });
  const local = readLocal(o);
  let list = local?.list ?? [];
  let error = '';
  if (o.project) {
    try {
      const files = await api<FileInfo[]>(`projects/${encodeURIComponent(o.project)}`);
      let saved: CheatEntry[] = [];
      if (files.some((f) => f.name === 'cheats.json')) {
        const parsed = validCheats(JSON.parse(new TextDecoder().decode(await readFile(o.project, 'cheats.json'))));
        if (!parsed) throw new Error('cheats.json has entries that are not valid cheats');
        saved = parsed;
      }
      if (!local?.unsaved) list = saved;
      o.fileReady = true;
    } catch (e) {
      error = `Could not load the project's cheats; its file is left untouched. ${(e as Error).message}`;
    }
  }
  if (owner !== o) return;
  // Cheats added while loading are kept.
  const added = state.cheats.filter((c) => !list.some((x) => x.id === c.id));
  set({ loading: false, loadError: error });
  apply([...list, ...added]);
  if (o.fileReady && (added.length || local?.unsaved)) persist(o, state.cheats);
}

/** Points the list at a project or ROM. Call it whenever either changes, even with the panel closed. */
export function openCheats(system: ClassicSystem, project?: string, romKey?: string) {
  const key = `${system}|${project ?? ''}|${project ? '' : (romKey ?? '')}`;
  if (owner?.key === key) return;
  owner = { key, storage: `wt.cheats.${key}`, project, fileReady: false };
  // The previous game's cheats must stop before the next list arrives.
  apply([]);
  scanner.reset();
  set({ saveError: '', search: freshSearch() });
  void load(owner);
}

export function retryLoad() {
  if (owner && !state.loading) void load(owner);
}
