// Advanced only: code converter, raw poke, and cheat file import/export.
import { Download, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { decode, encode, formatsFor } from '../../../../shared/cheatCodes';
import { parseCheats, toCht, toJson, toText } from '../../../../shared/cheatFiles';
import type { CheatEntry, CheatFormat, Width } from '../../../../shared/cheatTypes';
import type { ClassicSystem } from '../../api';
import { engine } from '../../cheats/engine';
import { newId, updateCheats, useCheatStore } from '../../cheats/store';
import { hex, maxOf, parseValue, validCheats } from './values';

const EXPORTS = [['cht', 'RetroArch .cht', toCht], ['txt', 'Plain text', toText], ['json', 'JSON', toJson]] as const;

export function Tools({ system, name }: { system: ClassicSystem; name: string }) {
  const { cheats } = useCheatStore();
  const formats = formatsFor(system) as { id: CheatFormat; label: string }[];
  const [chosen, setFormat] = useState<CheatFormat>(formats[0].id);
  const format = formats.some((f) => f.id === chosen) ? chosen : formats[0].id;
  const [code, setCode] = useState('');
  const [address, setAddress] = useState('');
  const [value, setValue] = useState('');
  const [compare, setCompare] = useState('');
  const [width, setWidth] = useState<Width>(8);
  const [message, setMessage] = useState<{ text: string; bad?: boolean }>({ text: '' });
  const file = useRef<HTMLInputElement>(null);

  const attempt = (work: () => string) => {
    try { setMessage({ text: work() }); } catch (e) { setMessage({ text: (e as Error).message, bad: true }); }
  };

  /** The address, value and compare fields, or an error naming the wrong one. */
  const fields = () => {
    const a = parseValue(address, 32, false, true);
    const v = parseValue(value, width, false, true);
    const c = compare.trim() ? parseValue(compare, width, false, true) : undefined;
    if (a === null) throw new Error('Address must be hex.');
    if (v === null) throw new Error(`Value must be hex, at most ${hex(maxOf(width), width / 4)}.`);
    if (c === null) throw new Error('Compare must be hex and fit the width, or be empty.');
    return { address: a, value: v, compare: c };
  };

  const toFields = () => attempt(() => {
    const list = decode(system, format, code.trim());
    const d = list[0];
    if (!d) throw new Error('That code could not be decoded.');
    setAddress(hex(d.address, 4));
    setValue(hex(d.value, d.width / 4));
    setCompare(d.compare === undefined ? '' : hex(d.compare, d.width / 4));
    setWidth(d.width);
    return `${list.length} write${list.length === 1 ? '' : 's'}: ${list.map((x) => `${hex(x.address, 4)} = ${hex(x.value, x.width / 4)}${x.compare === undefined ? '' : ` if ${hex(x.compare, 2)}`}${x.rom ? ' (ROM patch)' : ''}`).join(', ')}`;
  });

  const toCode = () => attempt(() => {
    const f = fields();
    // RAM addresses differ from ROM ones only by range; encode() rejects what a format cannot express.
    setCode(encode(system, format, { ...f, width, rom: false }));
    return 'Code created.';
  });

  const addCode = () => attempt(() => {
    const text = code.trim();
    const list = decode(system, format, text);
    if (!list.length) throw new Error('That code could not be decoded.');
    const base = { label: text, enabled: false, mode: 'freeze' as const, format };
    // ROM patches need the core's cheat engine; RAM writes are applied directly.
    const added: CheatEntry[] = list.some((d) => d.rom)
      ? [{ ...base, id: newId(), kind: 'code', code: text, address: list[0].address, width: list[0].width, value: list[0].value, compare: list[0].compare }]
      : list.map((d) => ({ ...base, id: newId(), kind: 'raw', address: d.address, width: d.width, value: d.value, compare: d.compare }));
    updateCheats((l) => [...l, ...added]);
    return `Added ${added.length} cheat${added.length === 1 ? '' : 's'}, switched off.`;
  });

  const addRaw = () => attempt(() => {
    const f = fields();
    updateCheats((l) => [...l, { id: newId(), label: `Value at ${hex(f.address, 4)}`, enabled: false, kind: 'raw', width, mode: 'freeze', ...f }]);
    return 'Added, switched off.';
  });

  const poke = () => attempt(() => {
    const f = fields();
    const region = engine.snapshot()?.find((r) => f.address >= r.base && f.address + width / 8 <= r.base + r.data.length);
    if (!region) throw new Error('That address is not in live memory. Is the game running?');
    if (!engine.poke(region.id, f.address - region.base, f.value, width)) throw new Error('That area is read only.');
    return `Wrote ${hex(f.value, width / 4)} to ${hex(f.address, 4)}.`;
  });

  const importFile = async (f: File) => {
    try {
      if (f.size > 1 << 20) throw new Error('Cheat files over 1 MB are not accepted.');
      const list = parseCheats(await f.text(), system);
      if (!list.length) throw new Error('No cheats for this console were found in the file.');
      // An entry the loader would reject must never reach the saved list.
      if (!validCheats(list)) throw new Error('The file has cheats with values out of range.');
      updateCheats((l) => [...l, ...list.map((c) => ({ ...c, id: newId() }))]);
      setMessage({ text: `Imported ${list.length} cheats from ${f.name}.` });
    } catch (e) {
      setMessage({ text: (e as Error).message, bad: true });
    }
  };

  const exportAs = (ext: string, make: (list: CheatEntry[], system: ClassicSystem) => string) => attempt(() => {
    const url = URL.createObjectURL(new Blob([make(cheats, system)], { type: 'text/plain' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: `${name}.${ext}` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return `Exported ${name}.${ext}.`;
  });

  const input = 'field w-full py-0.5 font-mono text-ink';
  return (
    <section className="flex flex-col gap-2 text-xs" aria-label="Cheat tools">
      <h3 className="font-semibold uppercase tracking-wide text-muted">Codes and raw memory</h3>
      <div className="flex flex-wrap gap-2">
        <select className="field py-0.5" aria-label="Code format" value={format} onChange={(e) => setFormat(e.target.value as CheatFormat)}>
          {formats.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
        </select>
        <input className={`${input} min-w-32 flex-1`} aria-label="Cheat code" placeholder="Cheat code" value={code} onChange={(e) => setCode(e.target.value)} />
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn px-2 py-0.5" disabled={!code.trim()} onClick={toFields}>Decode ↓</button>
        <button className="btn px-2 py-0.5" onClick={toCode}>Encode ↑</button>
        <button className="btn px-2 py-0.5" disabled={!code.trim()} onClick={addCode}>Add code to list</button>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))] gap-2 text-muted">
        <label>Address (hex)<input className={input} value={address} onChange={(e) => setAddress(e.target.value)} /></label>
        <label>Value (hex)<input className={input} value={value} onChange={(e) => setValue(e.target.value)} /></label>
        <label>Compare (hex)<input className={input} value={compare} onChange={(e) => setCompare(e.target.value)} /></label>
        <label>Width
          <select className={input} value={width} onChange={(e) => setWidth(Number(e.target.value) as Width)}>
            <option value={8}>8-bit</option><option value={16}>16-bit</option><option value={32}>32-bit</option>
          </select>
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn px-2 py-0.5" onClick={poke}>Poke now</button>
        <button className="btn px-2 py-0.5" onClick={addRaw}>Add address to list</button>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn px-2 py-0.5" onClick={() => file.current?.click()}><Upload size={13} /> Import</button>
        <input ref={file} type="file" hidden accept=".cht,.txt,.json" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
        {EXPORTS.map(([ext, label, make]) => (
          <button key={ext} className="btn px-2 py-0.5" disabled={!cheats.length} onClick={() => exportAs(ext, make)}><Download size={13} /> {label}</button>
        ))}
      </div>
      <p role="status" className={message.bad ? 'text-bad' : 'text-muted'}>{message.text}</p>
    </section>
  );
}
