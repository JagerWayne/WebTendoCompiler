// Cheat list import and export: RetroArch .cht, plain text, JSON. Imported text is untrusted.
import { decode, encode, formatsFor, gbCodes } from './cheatCodes';
import type { CheatEntry, CheatFormat, CheatSystem, Width } from './cheatTypes';

const MAX_TEXT = 1 << 20;
const MAX_ENTRIES = 2000;
const MAX_LABEL = 120;
/** snes9x and fceumm copy codes into small fixed buffers (snes9x: char[256] with strcpy). */
const maxCode = (system: CheatSystem) => (system === 'nes' || system === 'snes' ? 255 : 2048);

const clean = (label: unknown) => String(label ?? '').replace(/[\u0000-\u001f\u007f"]/g, ' ').trim().slice(0, MAX_LABEL);

/** One well-formed piece of a code, after splitting on '+'. */
const PIECE: Record<CheatSystem, RegExp> = {
  nes: /^([APZLGITYEOXUKSVN]{6}|[APZLGITYEOXUKSVN]{8}|[0-9A-F]{6}|[0-9A-F]{4}(\?[0-9A-F]{2})?:([0-9A-F]{2}){1,4})$/i,
  snes: /^([0-9A-F]{4}-[0-9A-F]{4}|[0-9A-F]{8}|[0-9A-F]{6}(\?[0-9A-F]{2})?:([0-9A-F]{2}){1,4})$/i,
  gb: /^([0-9A-F]{3}(-[0-9A-F]{3}){0,2}|[0-9A-F]{8}|[0-9A-F]{4}(\?[0-9A-F]{2})?:([0-9A-F]{2}){1,4})$/i,
  gbc: /^([0-9A-F]{3}(-[0-9A-F]{3}){0,2}|[0-9A-F]{8}|[0-9A-F]{4}(\?[0-9A-F]{2})?:([0-9A-F]{2}){1,4})$/i,
  gba: /^([0-9A-F]{4}|[0-9A-F]{8}|[0-9A-F]{12}|[0-9A-F]{16}|[0-9A-F]{8}(\?[0-9A-F]{2,8})?:[0-9A-F]{2,8})$/i,
};
const pieces = (code: string) => code.split(/[\s+;,]+/).filter(Boolean);
const wellFormed = (system: CheatSystem, code: string) => {
  const list = pieces(code);
  return code.length <= maxCode(system) && list.length > 0 && list.every((p) => PIECE[system].test(p));
};

/** The format a code is written in, or undefined when its shape does not settle it. */
function guess(system: CheatSystem, code: string): CheatFormat | undefined {
  const list = pieces(code);
  if (list[0].includes(':')) return 'raw';
  if (system === 'nes') return /^[APZLGITYEOXUKSVN]+$/i.test(list[0]) ? 'gg' : 'par';
  if (system === 'snes') return list[0].includes('-') ? 'gg' : 'par';
  if (system !== 'gba') return list[0].includes('-') || list[0].length === 3 ? 'gg' : 'gameshark';
  const joined = list.join('');
  if (list.some((p) => p.length === 4 || p.length === 12)) return 'codebreaker';
  if (joined.length % 16) return undefined;
  const fits = (['gameshark-v1', 'par-v3'] as const).filter((f) => {
    try { return decode(system, f, code).length > 0; } catch { return false; }
  });
  return fits.length === 1 ? fits[0] : undefined;
}

/** The separators each core's retro_cheat_set needs: gambatte wants whole "XXX-XXX-XXX" codes, mGBA split GBA halves. */
function normalise(system: CheatSystem, code: string, format?: CheatFormat): string {
  const list = pieces(code.toUpperCase());
  if (format === 'gg' && (system === 'gb' || system === 'gbc')) return gbCodes(list).join('+');
  const joined = list.join('');
  const size = format === 'codebreaker' || list.some((p) => p.length === 4 || p.length === 12) ? 12 : 16;
  if (system !== 'gba' || format === 'raw' || joined.includes(':') || joined.length % size) return list.join('+');
  return joined.match(new RegExp(`.{${size}}`, 'g'))!.map((line) => `${line.slice(0, 8)}+${line.slice(8)}`).join('+');
}

type Draft = Omit<CheatEntry, 'id'>;

/** Plain RAM writes become address entries; everything else stays a code for the core. */
function fromCode(system: CheatSystem, label: string, code: string, enabled: boolean, format?: CheatFormat): Draft[] {
  if (!wellFormed(system, code)) return [];
  const chosen = format ?? guess(system, code);
  const name = label || code.slice(0, MAX_LABEL);
  let text = normalise(system, code, chosen);
  let used = chosen;
  try {
    const list = decode(system, chosen!, code);
    if (list.every((d) => !d.rom)) {
      return list.map((d, i) => ({
        label: list.length > 1 ? `${name.slice(0, MAX_LABEL - 6)} #${i + 1}` : name, enabled, kind: 'raw', mode: 'freeze', format: chosen,
        address: d.address, width: d.width, value: d.value, ...(d.compare === undefined ? {} : { compare: d.compare }),
      }));
    }
    // The NES core does not understand AAAAVV, only AAAA:VV.
    if (system === 'nes' && chosen === 'par') { used = 'raw'; text = encode(system, 'raw', list); }
    const d = list[0];
    return [{ label: name, enabled, kind: 'code', mode: 'freeze', code: text, format: used, address: d.address, width: d.width, value: d.value,
      ...(d.compare === undefined ? {} : { compare: d.compare }) }];
  } catch {
    // Well formed but not expressible as writes (master, conditional, unknown encryption): the core may know it.
    return [{ label: name, enabled, kind: 'code', mode: 'freeze', code: text, format: chosen, address: 0, width: 8, value: 0 }];
  }
}

// ---- RetroArch .cht ----
// RetroArch cheat_manager.c: a "handler 1" entry's address is an offset into the core's system RAM, not a bus address.

const RAM_WINDOWS: Record<CheatSystem, readonly (readonly [offset: number, bus: number, size: number])[]> = {
  nes: [[0, 0, 0x800]],
  snes: [[0, 0x7e0000, 0x20000]],
  gb: [[0, 0xc000, 0x2000], [0x2000, 0xff80, 0x7f]], // gambatte memory map
  gbc: [[0, 0xc000, 0x2000], [0x2000, 0xff80, 0x7f]],
  gba: [[0, 0x02000000, 0x40000]], // mGBA flags no descriptors, so RetroArch falls back to EWRAM
};

function parseCht(text: string, system: CheatSystem): Draft[] {
  const cheats = new Map<number, Map<string, string>>();
  for (const line of text.split('\n')) {
    const m = /^\s*cheat(\d{1,5})_([a-z_]+)\s*=\s*(?:"([^"]*)"|([^\s#]*))/.exec(line);
    if (!m) continue;
    const i = Number(m[1]);
    if (!cheats.has(i)) {
      if (cheats.size >= MAX_ENTRIES) break;
      cheats.set(i, new Map());
    }
    cheats.get(i)!.set(m[2], m[3] ?? m[4] ?? '');
  }
  const read = (keys: Map<string, string>): Draft[] => {
    const label = clean(keys.get('desc'));
    const enabled = keys.get('enable') === 'true';
    const code = keys.get('code')?.trim();
    if (keys.get('handler') !== '1') return code ? fromCode(system, label, code, enabled) : [];
    // Increase/decrease/conditional, sub-byte, big-endian and repeated writes have no equivalent here.
    const width = ({ 3: 8, 4: 16, 5: 32 } as Record<string, Width>)[keys.get('memory_search_size') ?? '3'];
    const offset = Number(keys.get('address'));
    const value = Number(keys.get('value'));
    const plain = (keys.get('cheat_type') ?? '1') === '1' && keys.get('big_endian') !== 'true' && Number(keys.get('repeat_count') ?? 1) <= 1;
    const window = RAM_WINDOWS[system].find(([from, , size]) => offset >= from && offset < from + size);
    if (!plain || !width || !window || !Number.isInteger(offset) || !Number.isInteger(value) || value < 0 || value >= 2 ** width) return [];
    return [{ label: label || 'Cheat', enabled, kind: 'raw', mode: 'freeze', address: window[1] + offset - window[0], width, value }];
  };
  const out: Draft[] = [];
  for (const [, keys] of [...cheats].sort((a, b) => a[0] - b[0])) {
    if (out.length >= MAX_ENTRIES) break;
    out.push(...read(keys));
  }
  return out;
}

// ---- export ----

/** The code an entry is shared as, when the file format has no field for part of it. */
function asCode(entry: CheatEntry, system: CheatSystem): { code: string; format?: CheatFormat } {
  if (entry.kind === 'code') return { code: clean(entry.code).length ? entry.code!.replace(/[^0-9A-Za-z:?+\-]+/g, '+') : '', format: entry.format };
  if (entry.mode !== 'freeze') throw new Error(`"${entry.label}" is a ${entry.mode} cheat, which only JSON can store.`);
  return { code: encode(system, 'raw', { ...entry, rom: false }), format: 'raw' };
}

export function toCht(entries: CheatEntry[], system: CheatSystem): string {
  const blocks = entries.map((entry, i) => {
    const lines: [string, string | number | boolean][] = [['desc', clean(entry.label)]];
    const window = RAM_WINDOWS[system].find(([, bus, size]) => entry.address >= bus && entry.address + entry.width / 8 <= bus + size);
    if (entry.kind === 'raw' && entry.mode === 'freeze' && entry.compare === undefined && window) {
      lines.push(['handler', 1], ['memory_search_size', entry.width === 8 ? 3 : entry.width === 16 ? 4 : 5], ['cheat_type', 1],
        ['address', window[0] + entry.address - window[1]], ['value', entry.value]);
    } else {
      // Outside system RAM: hand the core a code in the form it parses.
      const native: CheatFormat = system === 'snes' ? 'par' : system === 'gb' || system === 'gbc' ? 'gameshark' : system === 'gba' ? (entry.width === 32 ? 'gameshark-v1' : 'codebreaker') : 'raw';
      // Only GBA formats hold more than a byte; elsewhere a wide value is written byte by byte, little-endian.
      const writes = system === 'gba' || entry.width === 8 ? [{ ...entry, rom: false }]
        : Array.from({ length: entry.width / 8 }, (_, k) => ({ address: entry.address + k, value: (entry.value >>> (8 * k)) & 0xff, width: 8 as const, rom: false }));
      const code = entry.kind === 'raw' && entry.mode === 'freeze' && entry.compare === undefined
        ? encode(system, native, writes).replace(/ /g, '+') : asCode(entry, system).code;
      lines.push(['code', code]);
    }
    lines.push(['enable', entry.enabled]);
    return lines.map(([key, value]) => `cheat${i}_${key} = "${value}"`).join('\n');
  });
  return `cheats = ${entries.length}\n\n${blocks.join('\n\n')}\n`;
}

/** Two lines per cheat: "# label" then "format:code". */
export function toText(entries: CheatEntry[], system: CheatSystem): string {
  return entries.map((entry) => {
    const { code, format } = asCode(entry, system);
    return `# ${clean(entry.label)}\n${format ? `${format}:` : ''}${code.replace(/ /g, '+')}\n`;
  }).join('\n');
}

export function toJson(entries: CheatEntry[], system: CheatSystem): string {
  return JSON.stringify({ type: 'webtendo-cheats', version: 1, system, cheats: entries }, null, 2);
}

// ---- import ----

/** How many leading words are code; the rest of the line is its description. */
function codeWords(system: CheatSystem, words: string[]): number {
  const piece = (w = '') => w !== '' && pieces(w).every((p) => PIECE[system].test(p));
  let n = 0;
  if (system !== 'gba') {
    // Later words must look like the first, or "010238CD 999 Lives" would swallow the number.
    while (piece(words[n]) && (!n || (words[n].length === words[0].length && words[0].length >= 6))) n++;
    return n;
  }
  for (;;) {
    const w = words[n];
    if (!piece(w)) return n;
    if (/[+:]/.test(w) || w.length === 12 || w.length === 16) n++;
    else if (w.length === 8 && /^([0-9A-F]{4}|[0-9A-F]{8})$/i.test(words[n + 1] ?? '')) n += 2;
    else return n;
  }
}

function parseText(text: string, system: CheatSystem): Draft[] {
  const out: Draft[] = [];
  let label = '';
  // GBA codes often span several lines, so bare consecutive lines are one cheat.
  let open: { label: string; code: string; format?: CheatFormat } | null = null;
  const flush = () => {
    if (open) out.push(...fromCode(system, open.label, open.code, false, open.format));
    open = null;
  };
  for (const raw of text.split('\n')) {
    if (out.length >= MAX_ENTRIES) break;
    let line = raw.trim();
    const comment = /^(?:#|\/\/|;)(.*)$/.exec(line);
    if (comment || !line) {
      flush();
      if (comment) label = clean(comment[1]);
      continue;
    }
    const named = /^(.*?):\s+(\S.*)$/.exec(line);
    let own = '';
    if (named && !formatsFor(system).some((f) => f.id === named[1].toLowerCase()) && codeWords(system, named[2].split(/\s+/))) {
      own = clean(named[1]);
      line = named[2];
    }
    const prefix = /^(gg|par-v3|par|gameshark-v1|gameshark|codebreaker|raw):\s*/i.exec(line);
    const format = formatsFor(system).find((f) => f.id === prefix?.[1].toLowerCase())?.id;
    if (prefix) line = line.slice(prefix[0].length);
    const words = line.split(/\s+/);
    const n = codeWords(system, words);
    if (!n) {
      flush();
      label = clean(line);
      continue;
    }
    const code = words.slice(0, n).join('+');
    const trailing = clean(words.slice(n).join(' '));
    if (system === 'gba' && open && !own && !trailing && !prefix && open.code.length + code.length < maxCode(system)) {
      open.code += `+${code}`;
    } else {
      flush();
      open = { label: own || trailing || label, code, format };
      if (system !== 'gba' || trailing || own) flush();
    }
    label = '';
  }
  flush();
  return out.slice(0, MAX_ENTRIES);
}

function fromJson(item: unknown, system: CheatSystem): Draft[] {
  if (typeof item !== 'object' || !item) return [];
  const e = item as Record<string, unknown>;
  const { kind, width, mode } = e;
  const int = (n: unknown, max: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max;
  if ((kind !== 'raw' && kind !== 'code') || (width !== 8 && width !== 16 && width !== 32)) return [];
  if (mode !== 'freeze' && mode !== 'once' && mode !== 'conditional') return [];
  const max = 2 ** width - 1;
  if (!int(e.address, 0xffffffff) || !int(e.value, max) || (e.compare !== undefined && !int(e.compare, max))) return [];
  if (kind === 'code' && (typeof e.code !== 'string' || !wellFormed(system, e.code))) return [];
  const format = formatsFor(system).find((f) => f.id === e.format)?.id;
  return [{
    label: clean(e.label) || 'Cheat', enabled: e.enabled === true, kind, mode, width, address: e.address, value: e.value,
    ...(kind === 'code' ? { code: e.code as string } : {}), ...(format ? { format } : {}), ...(e.compare === undefined ? {} : { compare: e.compare as number }),
  }];
}

function parseJson(text: string, system: CheatSystem): Draft[] {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error('The file is not valid JSON.'); }
  const file = data as { system?: unknown; cheats?: unknown } | null;
  const list = Array.isArray(data) ? data : file?.cheats;
  if (!Array.isArray(list)) throw new Error('The JSON file has no cheat list.');
  if (file?.system !== undefined && file.system !== system) throw new Error('These cheats are for another console.');
  return list.slice(0, MAX_ENTRIES).flatMap((item) => fromJson(item, system));
}

/** Detects the file type. Unreadable entries are skipped; ids are unique within the result. */
export function parseCheats(text: string, system: CheatSystem): CheatEntry[] {
  if (text.length > MAX_TEXT) throw new Error('Cheat files over 1 MB are not accepted.');
  const body = text.replace(/^﻿/, '').trim();
  // A "[Heading]" line also starts a text list.
  const json = /^[[{]/.test(body) && !/^\[[^\]\n{}"]*\]\s*(\n|$)/.test(body);
  const drafts = json ? parseJson(body, system)
    : /^\s*cheats\s*=|^\s*cheat\d+_/m.test(body) ? parseCht(body, system) : parseText(body, system);
  return drafts.slice(0, MAX_ENTRIES).map((draft, i) => ({ id: `import-${i}`, ...draft }));
}
