import { useEffect, useState } from 'react';
import type { RegionId } from '../../../../shared/cheatTypes';
import type { ClassicSystem } from '../../api';
import { engine } from '../../cheats/engine';
import { openCheats } from '../../cheats/store';
import { CheatLibrary } from '../cheatlib/CheatLibrary';
import { importCheats } from '../../cheats/store';
import { CheatList } from './List';
import { Search, type Running } from './Search';
import { Tools } from './Tools';

type Props = {
  system: ClassicSystem;
  project?: string;
  romKey?: string;
  /** ROM filename or project name, used to search the cheat library. */
  romName?: string;
  advanced: boolean;
  onJump: (region: RegionId, offset: number) => void;
};

export function Cheats({ system, project, romKey, romName, advanced, onJump }: Props) {
  const [library, setLibrary] = useState(false);
  useEffect(() => openCheats(system, project, romKey), [system, project, romKey]);

  // Which memory areas the running core offers; null while no game runs.
  const [running, setRunning] = useState<Running>(null);
  useEffect(() => {
    const look = () => {
      const next = engine.snapshot()?.map(({ id, label, writable }) => ({ id, label, writable })) ?? null;
      setRunning((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
    };
    look();
    const timer = setInterval(look, 2000);
    return () => clearInterval(timer);
  }, [system, project, romKey]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-auto p-3" aria-label="Cheats" role="region">
      <button className="btn self-start px-2 py-0.5 text-xs" aria-expanded={library} onClick={() => setLibrary(!library)}>Cheat Library</button>
      {library && <CheatLibrary system={system} romName={romName} onImport={importCheats} />}
      {!running && <p className="text-muted">Start a game to search its memory. Your saved cheats are listed below.</p>}
      <Search system={system} advanced={advanced} running={running} onJump={onJump} />
      <CheatList advanced={advanced} onJump={onJump} />
      {advanced && <Tools system={system} name={(project ?? romKey ?? system).replace(/[^\w-]+/g, '_')} />}
    </div>
  );
}
