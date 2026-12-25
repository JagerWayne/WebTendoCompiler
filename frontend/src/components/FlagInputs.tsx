import { useId } from 'react';
import { checkFlags, QUICK_FLAGS, tokenize, type FlagKind, type Toolchain } from '../../../shared/argv';

/** The typed flags as argv, plus what is wrong with them (same rules as the server). */
export function parseFlags(chain: Toolchain, kind: FlagKind, text: string) {
  try {
    const argv = tokenize(text);
    return { argv, errors: checkFlags(chain, kind, argv).map((p) => `${p.flag}: ${p.reason}`) };
  } catch (e) {
    return { argv: [], errors: [(e as Error).message] };
  }
}

function Field({ chain, kind, label, value, onChange }: { chain: Toolchain; kind: FlagKind; label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  const { errors } = parseFlags(chain, kind, value);
  return (
    <div className="min-w-0">
      <input
        className={`field w-full font-mono text-xs ${errors.length ? 'border-bad' : ''}`}
        aria-label={label} placeholder={label} aria-invalid={errors.length > 0} aria-describedby={errors.length ? id : undefined}
        spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)}
      />
      {errors.length > 0 && (
        <ul id={id} role="alert" className="mt-1 break-all text-xs text-bad">
          {errors.map((e, i) => <li key={i}>{e}</li>)}
        </ul>
      )}
    </div>
  );
}

type Props = {
  toolchain: Toolchain;
  asFlags: string;
  ldFlags: string;
  onAsFlags: (v: string) => void;
  onLdFlags: (v: string) => void;
};

export function FlagInputs({ toolchain, asFlags, ldFlags, onAsFlags, onLdFlags }: Props) {
  const words = asFlags.split(/\s+/).filter(Boolean);
  return (
    <div className="grid grid-cols-2 gap-2 border-t border-line p-2">
      <Field chain={toolchain} kind="compile" label="Compiler flags" value={asFlags} onChange={onAsFlags} />
      <Field chain={toolchain} kind="link" label="Linker flags" value={ldFlags} onChange={onLdFlags} />
      <div className="col-span-2 flex flex-wrap items-center gap-1" role="group" aria-label="Common compiler flags">
        {QUICK_FLAGS[toolchain].map((flag) => {
          const on = words.includes(flag);
          return (
            <button
              key={flag} type="button" className={`btn px-2 py-0.5 font-mono text-xs ${on ? 'border-accent text-accent' : ''}`} aria-pressed={on}
              onClick={() => onAsFlags(on ? words.filter((w) => w !== flag).join(' ') : [asFlags.trim(), flag].filter(Boolean).join(' '))}
            >
              {flag}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** GB/GBC only: assembly with RGBDS, or C with GBDK. */
export function ToolchainSelect({ label = 'Language / Toolchain', value, installed, onChange }: { label?: string; value: 'rgbds' | 'gbdk'; installed: boolean; onChange: (v: 'rgbds' | 'gbdk') => void }) {
  return (
    <div className="flex flex-col gap-1 px-2 pb-2 text-xs">
      <label className="flex items-center gap-2">
        {label}
        <select className="field min-w-0 flex-1 py-0.5" value={value} onChange={(e) => onChange(e.target.value as 'rgbds' | 'gbdk')}>
          <option value="rgbds">RGBDS ASM</option>
          <option value="gbdk">GBDK C</option>
        </select>
      </label>
      {value === 'gbdk' && !installed && <p role="alert" className="text-warn">GBDK is not installed. Run <code>setup.bat -GBDK</code>.</p>}
    </div>
  );
}
