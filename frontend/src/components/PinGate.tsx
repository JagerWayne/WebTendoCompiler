import { Gamepad2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

/** Shows a PIN screen until the server accepts this browser. Loopback never sees it. */
export function PinGate({ children }: { children: ReactNode }) {
  const [locked, setLocked] = useState<boolean | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  // Once unlocked the app stays mounted underneath, so a lost session never discards editor state.
  const entered = useRef(false);
  if (locked === false) entered.current = true;

  useEffect(() => {
    let alive = true;
    let timer: number;
    const poll = async () => {
      try {
        const h = await (await fetch('/api/health', { cache: 'no-store' })).json();
        if (alive) setLocked(!!h.authRequired);
      } catch {
        // Server down: let the app show its own offline state.
        if (alive) setLocked((v) => v ?? false);
      }
      if (alive) timer = window.setTimeout(poll, 5000);
    };
    void poll();
    return () => { alive = false; clearTimeout(timer); };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await fetch('/api/auth', { method: 'POST', body: JSON.stringify({ pin }), headers: { 'content-type': 'application/json' } });
      if (res.ok) setLocked(false);
      else setError((await res.json()).error ?? res.statusText);
      setPin('');
    } catch {
      setError('Cannot reach the server');
    }
  };

  return (
    <>
      {entered.current && <div className="contents" inert={!!locked}>{children}</div>}
      {locked && (
        <main className="fixed inset-0 z-50 flex items-center justify-center bg-base p-4">
          <form onSubmit={submit} className="flex w-full max-w-xs flex-col items-center gap-3 text-center">
            <Gamepad2 size={32} className="text-accent" />
            <h1 className="text-lg font-semibold">WebTendoCompiler</h1>
            <label htmlFor="pin" className="text-muted">Enter the PIN shown on the computer running the server.</label>
            <input
              id="pin" className="field w-full text-center font-mono text-2xl tracking-[0.4em]" autoFocus required
              inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6}
              value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            />
            {error && <p role="alert" className="text-bad">{error}</p>}
            <button className="btn btn-primary w-full" disabled={pin.length !== 6}>Connect</button>
          </form>
        </main>
      )}
    </>
  );
}
