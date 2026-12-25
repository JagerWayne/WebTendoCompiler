import { Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CheatEntry } from '../../../../shared/cheatTypes';
import { api, type ClassicSystem } from '../../api';
import { loadFile, useLibrary, type Found } from './store';

type Props = { system: ClassicSystem; romName?: string; onLoad: (entries: CheatEntry[]) => void };

// Kept outside the component so a dismissed or loaded suggestion stays gone after the panel remounts.
const handled = new Set<string>();

export function MatchChip({ system, romName, onLoad }: Props) {
  const [match, setMatch] = useState<{ key: string; file: Found }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [, redraw] = useState(0);
  const { version } = useLibrary();
  const wanted = `${system}|${romName}`;

  useEffect(() => {
    setMatch(undefined);
    setError('');
    if (!romName) return;
    let current = true;
    api<{ results: Found[] }>(`cheats/match?${new URLSearchParams({ console: system, name: romName })}`).then(
      (r) => current && r.results[0] && setMatch({ key: `${system}|${romName}`, file: r.results[0] }),
      // A suggestion is optional: not installed or offline just means no chip.
      () => {},
    );
    return () => { current = false; };
  }, [system, romName, version]);

  if (!match || match.key !== wanted || handled.has(wanted)) return null;
  const { file } = match;
  const hide = () => { handled.add(wanted); redraw((n) => n + 1); };
  const load = async () => {
    setBusy(true);
    try {
      const { entries } = await loadFile(file);
      onLoad(entries);
      hide();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <div role="status" className="flex flex-wrap items-center gap-2 border-b border-line bg-raised px-3 py-1.5 text-xs">
      <Sparkles size={13} className="shrink-0 text-accent" />
      <span className="min-w-0 flex-1 break-words">Matching cheat file found: {file.title}{file.region && !file.title.includes(`(${file.region}`) ? ` (${file.region})` : ''}</span>
      <button type="button" className="btn px-2 py-0.5" disabled={busy} onClick={() => void load()}>{busy ? 'Loading…' : 'Load Cheats'}</button>
      <button type="button" className="btn px-2 py-0.5" aria-label="Dismiss cheat suggestion" onClick={hide}><X size={13} /></button>
      {error && <span role="alert" className="w-full text-bad">{error}</span>}
    </div>
  );
}
