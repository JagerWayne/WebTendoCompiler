import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Gamepad2, Maximize, Play, RotateCcw, Square } from 'lucide-react';
import { useRef, useState, type PointerEvent, type ReactNode } from 'react';
import type { System } from '../api';
import { setLiveSource } from '../memory';

export type Rom = { url: string; system: System; label: string };

type EmulatorWindow = Window & { EJS_emulator?: { gameManager?: { simulateInput(player: number, button: number, value: number): void } } };

const CORE: Record<System, string> = { nes: 'nes', snes: 'snes', gb: 'gb', gbc: 'gb', gba: 'gba' };
// libretro joypad indexes
const B = 0, Y = 1, SELECT = 2, START = 3, UP = 4, DOWN = 5, LEFT = 6, RIGHT = 7, A = 8, X = 9, L = 10, R = 11;

const ARROWS: Record<string, ReactNode> = { Up: <ChevronUp />, Down: <ChevronDown />, Left: <ChevronLeft />, Right: <ChevronRight /> };

function Pad({ id, label, press, className = '' }: { id: number; label: string; press: (id: number, v: 0 | 1) => void; className?: string }) {
  const down = (e: PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    press(id, 1);
  };
  const up = () => press(id, 0);
  const key = (e: { key: string; repeat: boolean }, v: 0 | 1) => (e.key === ' ' || e.key === 'Enter') && !e.repeat && press(id, v);
  return (
    <button
      aria-label={label}
      className={`btn h-11 min-w-11 touch-none select-none active:border-accent active:bg-accent active:text-base ${className}`}
      onPointerDown={down}
      onPointerUp={up}
      onLostPointerCapture={up}
      onKeyDown={(e) => key(e, 1)}
      onKeyUp={(e) => key(e, 0)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {ARROWS[label] ?? label}
    </button>
  );
}

type Props = { rom: Rom | null; run: number; onPlay: () => void; onStop: () => void };

export function Emulator({ rom, run, onPlay, onStop }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [touch, setTouch] = useState(() => matchMedia('(pointer: coarse), (max-width: 1023px)').matches);
  const press = (id: number, v: 0 | 1) =>
    (frame.current?.contentWindow as EmulatorWindow | null)?.EJS_emulator?.gameManager?.simulateInput(0, id, v);
  const shoulders = rom?.system === 'snes' || rom?.system === 'gba';

  return (
    <section className="panel h-full" aria-label="Emulator">
      <div className="panel-title">
        <span className="truncate">{rom ? rom.label : 'Emulator'}</span>
        <span className="flex gap-1">
          <button className="btn px-2 py-0.5" aria-pressed={touch} aria-label="Touch controls" title="Touch controls" onClick={() => setTouch(!touch)}><Gamepad2 size={14} /></button>
          <button className="btn px-2 py-0.5" disabled={!rom} aria-label="Restart game" title="Restart game" onClick={onPlay}><RotateCcw size={14} /></button>
          <button className="btn px-2 py-0.5" disabled={!rom || !run} aria-label="Fullscreen" title="Fullscreen" onClick={() => frame.current?.requestFullscreen()}><Maximize size={14} /></button>
          <button className="btn px-2 py-0.5" disabled={!run} aria-label="Stop game" title="Stop game" onClick={onStop}><Square size={14} /></button>
        </span>
      </div>
      <div className="relative min-h-[180px] flex-1 bg-black">
        {rom && run ? (
          // A new key per run tears the previous emulator down completely.
          <iframe
            key={run}
            ref={(el) => { frame.current = el; setLiveSource(el, rom.system); }}
            title={`${rom.system} emulator`}
            className="absolute inset-0 h-full w-full border-0"
            allow="autoplay; fullscreen; gamepad"
            src={`/player.html?core=${CORE[rom.system]}&rom=${encodeURIComponent(rom.url)}`}
            onLoad={() => frame.current?.contentWindow?.focus()}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center text-muted">
            {rom ? (
              <button className="btn btn-primary" onClick={onPlay}><Play size={16} /> Play</button>
            ) : (
              <p>Build a project or drop a ROM to play it here.</p>
            )}
          </div>
        )}
      </div>
      {rom && run > 0 && touch && (
        <div className="flex shrink-0 items-end justify-between gap-2 border-t border-line p-2" aria-label="On-screen controller" role="group">
          <div className="flex flex-col gap-1">
            {shoulders && <Pad id={L} label="L" press={press} />}
            <div className="grid grid-cols-3 gap-1">
              <Pad id={UP} label="Up" press={press} className="col-start-2" />
              <Pad id={LEFT} label="Left" press={press} className="col-start-1 row-start-2" />
              <Pad id={RIGHT} label="Right" press={press} className="col-start-3 row-start-2" />
              <Pad id={DOWN} label="Down" press={press} className="col-start-2 row-start-3" />
            </div>
          </div>
          <div className="flex gap-1">
            <Pad id={SELECT} label="Select" press={press} className="h-8 text-xs" />
            <Pad id={START} label="Start" press={press} className="h-8 text-xs" />
          </div>
          <div className="flex flex-col items-end gap-1">
            {shoulders && <Pad id={R} label="R" press={press} />}
            {rom.system === 'snes' && (
              <div className="flex gap-1">
                <Pad id={Y} label="Y" press={press} className="rounded-full" />
                <Pad id={X} label="X" press={press} className="rounded-full" />
              </div>
            )}
            <div className="flex gap-1">
              <Pad id={B} label="B" press={press} className="rounded-full" />
              <Pad id={A} label="A" press={press} className="rounded-full" />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
