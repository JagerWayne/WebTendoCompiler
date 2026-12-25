type Props = {
  axis: 'x' | 'y';
  value: number;
  min: number;
  max: number;
  label: string;
  /** +1 if dragging right/down grows the controlled pane, -1 if it shrinks it. */
  direction?: 1 | -1;
  onChange: (v: number) => void;
};

export function Splitter({ axis, value, min, max, label, direction = 1, onChange }: Props) {
  const set = (v: number) => onChange(Math.min(max, Math.max(min, v)));
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      className={`shrink-0 touch-none bg-line transition-colors hover:bg-accent ${axis === 'x' ? 'w-1.5 cursor-col-resize' : 'h-1.5 cursor-row-resize max-lg:hidden'}`}
      onPointerDown={(e) => {
        const el = e.currentTarget;
        const start = axis === 'x' ? e.clientX : e.clientY;
        el.setPointerCapture(e.pointerId);
        el.onpointermove = (m) => set(value + ((axis === 'x' ? m.clientX : m.clientY) - start) * direction);
        el.onlostpointercapture = () => (el.onpointermove = null);
      }}
      onKeyDown={(e) => {
        const back = axis === 'x' ? 'ArrowLeft' : 'ArrowUp';
        const forward = axis === 'x' ? 'ArrowRight' : 'ArrowDown';
        if (e.key === back || e.key === forward) set(value + (e.key === forward ? 24 : -24) * direction);
        else if (e.key === 'Home') set(min);
        else if (e.key === 'End') set(max);
        else return;
        e.preventDefault();
      }}
    />
  );
}
