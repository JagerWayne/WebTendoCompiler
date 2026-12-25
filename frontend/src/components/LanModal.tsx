import qrcode from 'qrcode-generator';
import { Smartphone, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { qrPath } from '../../../shared/qr';
import { api } from '../api';

type LanInfo = { enabled: boolean; urls?: string[]; pin?: string };

function Qr({ text }: { text: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const { d, size } = qrPath(qr.getModuleCount(), (r, c) => qr.isDark(r, c));
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="h-48 w-48 rounded bg-white" role="img" aria-label={`QR code for ${text}`} shapeRendering="crispEdges">
      <path d={d} fill="#000" />
    </svg>
  );
}

/** Header button and dialog for pairing a phone. */
export function LanButton() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [info, setInfo] = useState<LanInfo | null>(null);
  const [error, setError] = useState('');

  const open = () => {
    setError('');
    dialog.current?.showModal();
    api<LanInfo>('lan', { cache: 'no-store' }).then(setInfo, (e: Error) => setError(e.message));
  };

  return (
    <>
      <button className="btn px-2" aria-label="Connect phone or LAN" title="Connect phone / LAN" aria-haspopup="dialog" onClick={open}>
        <Smartphone size={14} />
      </button>
      <dialog ref={dialog} aria-labelledby="lan-title" className="m-auto w-[min(22rem,92vw)] rounded-lg border border-line bg-panel p-0 text-ink backdrop:bg-black/60">
        <div className="panel-title">
          <h2 id="lan-title">Connect phone / LAN</h2>
          <button className="btn px-2 py-0.5" aria-label="Close" onClick={() => dialog.current?.close()}><X size={14} /></button>
        </div>
        <div className="flex flex-col items-center gap-3 p-4 text-center">
          {error && <p role="alert" className="text-bad">{error}</p>}
          {!error && !info && <p className="text-muted">Loading…</p>}
          {!error && info && !info.enabled && (
            <p className="text-muted">
              LAN access is off, so only this computer can open the app. Stop the server, run <code>start-lan.bat</code>, and
              allow it on private networks if Windows Firewall asks.
            </p>
          )}
          {!error && info?.enabled && (info.urls?.length ? (
            <>
              <Qr text={info.urls[0]} />
              {info.urls.map((u) => <code key={u} className="select-all break-all">{u}</code>)}
              {info.pin
                ? <p>PIN <strong className="font-mono text-xl tracking-[0.3em] select-all">{info.pin}</strong></p>
                : <p className="text-muted">The PIN is shown on the computer running the server.</p>}
              <p className="text-xs text-muted">Same Wi-Fi network only. The connection is not encrypted, so use a network you trust.</p>
            </>
          ) : <p className="text-muted">No network address found. Connect this computer to a network.</p>)}
        </div>
      </dialog>
    </>
  );
}
