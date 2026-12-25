import { ArrowUpCircle, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { UpdateCheck } from './types';
import { api, stream } from '../../api';

/** Installed romdev version, with a one-click update when npm has a newer one. */
export function UpdateBadge() {
  const [info, setInfo] = useState<UpdateCheck | null>(null);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');

  const check = (force = false) =>
    api<UpdateCheck>(`updates/check${force ? '?force=1' : ''}`, { cache: 'no-store' })
      .then((i) => { setInfo(i); setError(''); }, (e: Error) => setError(e.message));
  useEffect(() => { void check(); }, []);

  const update = async () => {
    setError('');
    setProgress('Updating romdev…');
    try {
      await stream('updates/romdev', '{}', (l) => setProgress(l.text));
      await check(true);
    } catch (e) {
      setError((e as Error).message);
    }
    setProgress('');
  };

  return (
    <div className="flex flex-col gap-1 text-xs" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono">
          {!info ? 'Checking versions…' : info.currentVersion ? `romdev v${info.currentVersion}` : 'romdev not installed'}
        </span>
        {info?.updateAvailable && (
          <>
            <a className="text-accent underline" href={info.changelogUrl} target="_blank" rel="noreferrer">
              Update available: v{info.latestVersion}
            </a>
            <button className="btn px-2 py-0.5" disabled={!!progress} onClick={update}><ArrowUpCircle size={12} /> Update</button>
          </>
        )}
        <button className="btn px-1.5 py-0.5" aria-label="Check for updates again" title="Check again" disabled={!!progress} onClick={() => check(true)}>
          <RefreshCw size={12} />
        </button>
      </div>
      {progress && <p className="truncate text-muted">{progress}</p>}
      {info?.offline && <p className="text-muted">Could not reach npm, so the latest version is unknown. Are you offline?</p>}
      {error && <p role="alert" className="text-bad">{error}</p>}
    </div>
  );
}
