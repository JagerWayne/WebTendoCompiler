import { useState } from 'react';
import { api, PLATFORMS, type Launcher, type System } from '../api';

/** Advanced: the desktop emulator this console opens in. Shown only when the client is on the host machine. */
export function LauncherPath({ system, launcher, onSaved }: { system: System; launcher: Launcher; onSaved: (l: Launcher) => void }) {
  const [path, setPath] = useState(launcher.emulators[system] ?? '');
  const [error, setError] = useState('');
  const save = async () => {
    setError('');
    try {
      await api('launcher', { method: 'PUT', body: JSON.stringify({ system, path: path.trim() }), headers: { 'content-type': 'application/json' } });
      onSaved(await api<Launcher>('launcher'));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="flex flex-col gap-1 border-t border-line p-2 text-xs">
      <label className="flex flex-col gap-1">
        Local emulator for {PLATFORMS[system].label} ({PLATFORMS[system].recommendedDesktopEmulator})
        <span className="flex gap-2">
          <input className="field min-w-0 flex-1 font-mono" value={path} spellCheck={false} placeholder="C:\path\to\emulator.exe" onChange={(e) => setPath(e.target.value)} />
          <button type="button" className="btn px-2 py-0.5" onClick={save}>Save</button>
        </span>
      </label>
      {error && <p role="alert" className="text-bad">{error}</p>}
    </div>
  );
}
