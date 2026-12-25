import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, ExternalLink, Gamepad2, Maximize, Play, RotateCcw, Square } from 'lucide-react';
import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { PLATFORMS, isClassic, type Artifact, type Launcher, type System } from '../api';
import { setLiveSource } from '../memory';

export type Rom = { url: string; system: System; label: string };
/** A finished build. Consoles without a browser core only get this card. */
export type Built = { system: System; jobId: string; artifacts: Artifact[]; label: string };

type EmulatorWindow = Window & { EJS_emulator?: { gameManager?: { simulateInput(player: number, button: number, value: number): void } } };

// libretro joypad indexes, as EmulatorJS's own control schemes use them (checked against its source).
const B = 0, Y = 1, SELECT = 2, START = 3, UP = 4, DOWN = 5, LEFT = 6, RIGHT = 7, A = 8, X = 9, L = 10, R = 11, Z = 12;
// N64 C buttons, and the Virtual Boy right d-pad. Analog zones: 16 right, 17 left, 18 down, 19 up.
const C_UP = 23, C_DOWN = 22, C_LEFT = 21, C_RIGHT = 20;
const RPAD_RIGHT = 16, RPAD_LEFT = 17, RPAD_DOWN = 18, RPAD_UP = 19;
const ANALOG_MAX = 32767;
const isAnalog = (id: number) => id >= 16;

const ARROWS: Record<string, ReactNode> = { Up: <ChevronUp />, Down: <ChevronDown />, Left: <ChevronLeft />, Right: <ChevronRight /> };
const VECTOR: Record<string, [number, number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

type Press = (id: number, v: 0 | 1) => void;

function Pad({ id, label, press, className = '' }: { id: number; label: string; press: Press; className?: string }) {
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

/** An analog stick: drag it, or use the arrow keys while it has focus. */
function Stick({ label, move }: { label: string; move: (x: number, y: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const aim = (e: PointerEvent<HTMLDivElement>) => {
    const r = box.current!.getBoundingClientRect();
    const clamp = (v: number) => Math.max(-1, Math.min(1, v));
    move(clamp(((e.clientX - r.left) / r.width) * 2 - 1), clamp(((e.clientY - r.top) / r.height) * 2 - 1));
  };
  const arrow = (e: KeyboardEvent<HTMLDivElement>, on: boolean) => {
    const v = VECTOR[e.key];
    if (!v || e.repeat) return;
    e.preventDefault();
    if (on) move(v[0], v[1]);
    else move(0, 0);
  };
  return (
    <div
      ref={box}
      role="application"
      aria-label={label}
      tabIndex={0}
      className="relative h-24 w-24 touch-none select-none rounded-full border border-line bg-raised focus-visible:outline-2 focus-visible:outline-accent"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); aim(e); }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) aim(e); }}
      onPointerUp={() => move(0, 0)}
      onLostPointerCapture={() => move(0, 0)}
      onKeyDown={(e) => arrow(e, true)}
      onKeyUp={(e) => arrow(e, false)}
      onContextMenu={(e) => e.preventDefault()}
    />
  );
}

/** Buttons for one console. Layouts follow the physical controller, grouped left, centre, right. */
function Controls({ system, press, setInput }: { system: System; press: Press; setInput: (id: number, value: number) => void }) {
  const stick = (x: number, y: number) => {
    setInput(RPAD_RIGHT, Math.max(x, 0) * ANALOG_MAX);
    setInput(RPAD_LEFT, Math.max(-x, 0) * ANALOG_MAX);
    setInput(RPAD_DOWN, Math.max(y, 0) * ANALOG_MAX);
    setInput(RPAD_UP, Math.max(-y, 0) * ANALOG_MAX);
  };
  const dpad = (cls: string, up: number, down: number, left: number, right: number, name: string) => (
    <div className={`grid grid-cols-3 gap-1 ${cls}`} role="group" aria-label={name}>
      <Pad id={up} label="Up" press={press} className="col-start-2" />
      <Pad id={left} label="Left" press={press} className="col-start-1 row-start-2" />
      <Pad id={right} label="Right" press={press} className="col-start-3 row-start-2" />
      <Pad id={down} label="Down" press={press} className="col-start-2 row-start-3" />
    </div>
  );

  if (system === 'n64') {
    return (
      <>
        <div className="flex flex-col gap-1">
          <Pad id={L} label="L" press={press} />
          <Stick label="Analog stick (drag or arrow keys)" move={stick} />
        </div>
        <div className="flex flex-col items-center gap-1">
          <Pad id={Z} label="Z" press={press} className="px-3" />
          <Pad id={START} label="Start" press={press} className="h-8 text-xs" />
        </div>
        <div className="flex flex-col items-end gap-1">
          <Pad id={R} label="R" press={press} />
          <div className="grid grid-cols-3 gap-1" role="group" aria-label="C buttons">
            <Pad id={C_UP} label="C up" press={press} className="col-start-2 text-xs" />
            <Pad id={C_LEFT} label="C left" press={press} className="col-start-1 row-start-2 text-xs" />
            <Pad id={C_RIGHT} label="C right" press={press} className="col-start-3 row-start-2 text-xs" />
            <Pad id={C_DOWN} label="C down" press={press} className="col-start-2 row-start-3 text-xs" />
          </div>
          <div className="flex gap-1">
            <Pad id={B} label="B" press={press} className="rounded-full" />
            <Pad id={A} label="A" press={press} className="rounded-full" />
          </div>
        </div>
      </>
    );
  }

  if (system === 'vb') {
    return (
      <>
        <div className="flex flex-col gap-1">
          <Pad id={L} label="L" press={press} />
          {dpad('', UP, DOWN, LEFT, RIGHT, 'Left D-pad')}
        </div>
        <div className="flex flex-col items-center gap-1">
          <Pad id={SELECT} label="Select" press={press} className="h-8 text-xs" />
          <Pad id={START} label="Start" press={press} className="h-8 text-xs" />
        </div>
        <div className="flex flex-col items-end gap-1">
          <Pad id={R} label="R" press={press} />
          {dpad('', RPAD_UP, RPAD_DOWN, RPAD_LEFT, RPAD_RIGHT, 'Right D-pad')}
          <div className="flex gap-1">
            <Pad id={B} label="B" press={press} className="rounded-full" />
            <Pad id={A} label="A" press={press} className="rounded-full" />
          </div>
        </div>
      </>
    );
  }

  // NES, SNES, Game Boy family, GBA, DS: D-pad left, Start and Select centre, face buttons right.
  const shoulders = system === 'snes' || system === 'gba' || system === 'nds';
  const xy = system === 'snes' || system === 'nds';
  return (
    <>
      <div className="flex flex-col gap-1">
        {shoulders && <Pad id={L} label="L" press={press} />}
        {dpad('', UP, DOWN, LEFT, RIGHT, 'D-pad')}
      </div>
      <div className="flex gap-1">
        <Pad id={SELECT} label="Select" press={press} className="h-8 text-xs" />
        <Pad id={START} label="Start" press={press} className="h-8 text-xs" />
      </div>
      <div className="flex flex-col items-end gap-1">
        {shoulders && <Pad id={R} label="R" press={press} />}
        {xy && (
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
    </>
  );
}

/** Shown instead of the player for consoles with no browser core. */
function BuildCard({ built, launcher, onOpen }: { built: Built; launcher: Launcher | null; onOpen: (name: string) => void }) {
  const platform = PLATFORMS[built.system];
  const main = built.artifacts[0];
  const path = launcher?.emulators[built.system];
  return (
    <section aria-label="Build artifact" className="flex flex-col gap-3 p-4 text-sm">
      <h3 className="font-semibold text-ok">Build artifact ready</h3>
      <p className="text-muted">{built.label}. Recommended desktop emulator: {platform.recommendedDesktopEmulator}.</p>
      <ul className="flex flex-col gap-2">
        {built.artifacts.map((a) => (
          <li key={a.name} className="flex flex-col gap-0.5 rounded border border-line p-2">
            <a className="btn w-fit" href={`/builds/${built.jobId}/${encodeURIComponent(a.name)}`} download><Download size={14} /> {a.name}</a>
            <span className="text-xs text-muted">{a.size.toLocaleString()} bytes</span>
            <code className="break-all text-xs text-muted">sha256 {a.sha256}</code>
          </li>
        ))}
      </ul>
      {launcher?.allowed && main && (
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn" disabled={!path} onClick={() => onOpen(main.name)}><ExternalLink size={14} /> Open in local emulator</button>
          {!path && <span className="text-xs text-muted">Set the emulator path under Advanced.</span>}
        </div>
      )}
    </section>
  );
}

type Props = {
  rom: Rom | null;
  run: number;
  onPlay: () => void;
  onStop: () => void;
  built: Built | null;
  launcher: Launcher | null;
  onOpen: (name: string) => void;
};

export function Emulator({ rom, run, onPlay, onStop, built, launcher, onOpen }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [touch, setTouch] = useState(() => matchMedia('(pointer: coarse), (max-width: 1023px)').matches);
  const [grey, setGrey] = useState(false);
  const setInput = (id: number, value: number) =>
    (frame.current?.contentWindow as EmulatorWindow | null)?.EJS_emulator?.gameManager?.simulateInput(0, id, value);
  const press: Press = (id, v) => setInput(id, v ? (isAnalog(id) ? ANALOG_MAX : 1) : 0);
  const core = rom ? PLATFORMS[rom.system].core : null;

  return (
    <section className="panel h-full" aria-label="Emulator">
      <div className="panel-title">
        <span className="truncate">{rom ? rom.label : 'Emulator'}</span>
        <span className="flex gap-1">
          {rom?.system === 'vb' && (
            <button className="btn px-2 py-0.5 text-xs" aria-pressed={grey} onClick={() => setGrey(!grey)}>{grey ? 'Grey' : 'Red'}</button>
          )}
          <button className="btn px-2 py-0.5" aria-pressed={touch} aria-label="Touch controls" title="Touch controls" onClick={() => setTouch(!touch)}><Gamepad2 size={14} /></button>
          <button className="btn px-2 py-0.5" disabled={!rom} aria-label="Restart game" title="Restart game" onClick={onPlay}><RotateCcw size={14} /></button>
          <button className="btn px-2 py-0.5" disabled={!rom || !run} aria-label="Fullscreen" title="Fullscreen" onClick={() => frame.current?.requestFullscreen()}><Maximize size={14} /></button>
          <button className="btn px-2 py-0.5" disabled={!run} aria-label="Stop game" title="Stop game" onClick={onStop}><Square size={14} /></button>
        </span>
      </div>
      <div className={`relative flex-1 bg-black ${rom?.system === 'nds' ? 'min-h-[360px]' : 'min-h-[180px]'}`}>
        {rom && run && core ? (
          // A new key per run tears the previous emulator down completely.
          <iframe
            key={run}
            ref={(el) => { frame.current = el; if (isClassic(rom.system)) setLiveSource(el, rom.system); }}
            title={`${PLATFORMS[rom.system].label} emulator`}
            className={`absolute inset-0 h-full w-full border-0 ${grey ? 'grayscale' : ''}`}
            allow="autoplay; fullscreen; gamepad"
            src={`/player.html?core=${core}&rom=${encodeURIComponent(rom.url)}`}
            onLoad={() => frame.current?.contentWindow?.focus()}
          />
        ) : built && !core ? (
          <BuildCard built={built} launcher={launcher} onOpen={onOpen} />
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
      {(rom?.system === 'megaduck' || rom?.system === 'pocket') && run > 0 && (
        <p role="note" className="border-t border-line px-2 py-1 text-xs text-warn">Game Boy preview, not an emulator of the {PLATFORMS[rom.system].label}.</p>
      )}
      {rom && run > 0 && core && touch && (
        <div className="flex shrink-0 flex-wrap items-end justify-between gap-2 border-t border-line p-2" aria-label="On-screen controller" role="group">
          <Controls system={rom.system} press={press} setInput={setInput} />
        </div>
      )}
    </section>
  );
}
