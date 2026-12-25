// Console cheat code formats: code string <-> address/value writes. Pure, no DOM.
// Algorithms follow FCEUX cheat.cpp (NES GG), snes9x cheats2.cpp (SNES), mGBA gb/cheats.c (GB), Pan Docs
// (GB GameShark), mGBA gameshark.c / parv3.c / codebreaker.c (GBA).
import type { CheatFormat, CheatSystem, Decoded, Width } from './cheatTypes';

const LABELS: Record<CheatFormat, string> = {
  gg: 'Game Genie', par: 'Pro Action Replay', gameshark: 'GameShark',
  'gameshark-v1': 'GameShark / Action Replay v1-v2', 'par-v3': 'Action Replay v3',
  codebreaker: 'CodeBreaker', raw: 'Raw (address:value)',
};

export function formatsFor(system: CheatSystem): { id: CheatFormat; label: string }[] {
  const ids: CheatFormat[] = system === 'gba' ? ['gameshark-v1', 'par-v3', 'codebreaker', 'raw']
    : system === 'nes' || system === 'snes' ? ['gg', 'par', 'raw'] : ['gg', 'gameshark', 'raw'];
  return ids.map((id) => ({ id, label: LABELS[id] }));
}

const fail = (message: string): never => { throw new Error(message); };
const hex = (n: number, digits: number) => (n >>> 0).toString(16).toUpperCase().padStart(digits, '0');
const maxOf = (width: Width) => (width === 32 ? 0xffffffff : (1 << width) - 1);
const busDigits = (system: CheatSystem) => (system === 'gba' ? 8 : system === 'snes' ? 6 : 4);

/** Whether a bus address is cartridge ROM, which can be patched but not written. */
export function isRom(system: CheatSystem, address: number): boolean {
  if (system === 'gba') return address >= 0x08000000 && address < 0x0e000000;
  if (system === 'nes') return address >= 0x8000;
  if (system !== 'snes') return address < 0x8000;
  const bank = address >>> 16;
  if (bank === 0x7e || bank === 0x7f) return false;
  return (address & 0xffff) >= 0x8000 || ((bank & 0x7f) >= 0x40 && !(bank >= 0x70 && bank <= 0x7d));
}

const write = (system: CheatSystem, address: number, value: number, width: Width = 8, compare?: number): Decoded => ({
  address, value, width, rom: isRom(system, address), ...(compare === undefined ? {} : { compare }),
});

// ---- Game Genie ----

const NES_LETTERS = 'APZLGITYEOXUKSVN';

function decodeNesGg(code: string): Decoded {
  if (!/^([APZLGITYEOXUKSVN]{6}|[APZLGITYEOXUKSVN]{8})$/.test(code)) fail(`"${code}" is not a NES Game Genie code (6 or 8 of ${NES_LETTERS}).`);
  const n = [...code].map((c) => NES_LETTERS.indexOf(c));
  const long = n.length === 8;
  const address = 0x8000 | ((n[3] & 7) << 12) | ((n[5] & 7) << 8) | ((n[4] & 8) << 8) | ((n[2] & 7) << 4) | ((n[1] & 8) << 4) | (n[4] & 7) | (n[3] & 8);
  const value = ((n[1] & 7) << 4) | ((n[0] & 8) << 4) | (n[0] & 7) | (n[long ? 7 : 5] & 8);
  const compare = long ? ((n[7] & 7) << 4) | ((n[6] & 8) << 4) | (n[6] & 7) | (n[5] & 8) : undefined;
  return { address, value, width: 8, rom: true, ...(compare === undefined ? {} : { compare }) };
}

function encodeNesGg({ address: a, value: v, compare: c }: Decoded): string {
  const n = [(v & 7) | ((v >> 4) & 8), ((v >> 4) & 7) | ((a >> 4) & 8), ((a >> 4) & 7) | (c === undefined ? 0 : 8),
    ((a >> 12) & 7) | (a & 8), (a & 7) | ((a >> 8) & 8)];
  if (c === undefined) n.push(((a >> 8) & 7) | (v & 8));
  else n.push(((a >> 8) & 7) | (c & 8), (c & 7) | ((c >> 4) & 8), ((c >> 4) & 7) | (v & 8));
  return n.map((i) => NES_LETTERS[i]).join('');
}

const SNES_LETTERS = 'DF4709156BC8A23E';
/** [mask in the scrambled word, left shift into the address] (snes9x S9xGameGenieToRaw). */
const SNES_BITS = [[0x003c00, 10], [0x00003c, 14], [0xf00000, -8], [0x000003, 10], [0x00c000, -6], [0x0f0000, -12], [0x0003c0, -6]] as const;
const shift = (n: number, by: number) => (by < 0 ? n >>> -by : n << by);

function decodeSnesGg(code: string): Decoded {
  if (!/^[0-9A-F]{4}-[0-9A-F]{4}$/.test(code)) fail(`"${code}" is not a SNES Game Genie code (XXXX-XXXX).`);
  const data = parseInt([...code.replace('-', '')].map((c) => SNES_LETTERS.indexOf(c).toString(16)).join(''), 16);
  const address = SNES_BITS.reduce((out, [mask, by]) => out | shift(data & mask, by), 0);
  return { address, value: data >>> 24, width: 8, rom: true };
}

function encodeSnesGg({ address, value }: Decoded): string {
  const scrambled = SNES_BITS.reduce((out, [mask, by]) => out | (shift(address, -by) & mask), 0);
  const s = [...hex(value, 2) + hex(scrambled, 6)].map((c) => SNES_LETTERS[parseInt(c, 16)]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

const ror8 = (n: number, by: number) => ((n >> by) | (n << (8 - by))) & 0xff;

function decodeGbGg(code: string): Decoded {
  if (!/^[0-9A-F]{3}-[0-9A-F]{3}(-[0-9A-F]{3})?$/.test(code)) fail(`"${code}" is not a Game Boy Game Genie code (XXX-XXX or XXX-XXX-XXX).`);
  const [op1, op2, op3] = code.split('-').map((part) => parseInt(part, 16));
  const address = ((op1 & 0xf) << 8) | ((op2 >> 4) & 0xff) | (((op2 & 0xf) ^ 0xf) << 12);
  if (address >= 0x8000) fail(`"${code}" points outside ROM.`);
  const compare = op3 === undefined ? undefined : ror8(((op3 >> 4) & 0xf0) | (op3 & 0xf), 2) ^ 0xba;
  return { address, value: op1 >> 4, width: 8, rom: true, ...(compare === undefined ? {} : { compare }) };
}

function encodeGbGg({ address, value, compare }: Decoded): string {
  const code = `${hex(value, 2)}${hex((address >> 8) & 0xf, 1)}-${hex(address & 0xff, 2)}${hex((address >> 12) ^ 0xf, 1)}`;
  if (compare === undefined) return code;
  const stored = ror8(compare ^ 0xba, 6); // rotate left by 2
  // The middle digit is ignored by decoders; published codes always carry G xor 8.
  return `${code}-${hex(stored >> 4, 1)}${hex((stored >> 4) ^ 8, 1)}${hex(stored & 0xf, 1)}`;
}

// ---- GBA encryption ----

const SEEDS = {
  'gameshark-v1': [0x09f4fbbd, 0x9681884a, 0x352027e9, 0xf3dee5a7],
  'par-v3': [0x7aa9648f, 0x7fae6994, 0xc0efaad5, 0x42712c57],
} as const;
type Sealed = keyof typeof SEEDS;

const mix = (x: number, sum: number, k0: number, k1: number) => (((x << 4) + k0) ^ (x + sum) ^ ((x >>> 5) + k1)) >>> 0;

function tea(format: Sealed, a: number, b: number, encrypt: boolean): [number, number] {
  const s = SEEDS[format];
  let sum = encrypt ? 0 : 0xc6ef3720;
  for (let i = 0; i < 32; i++) {
    if (encrypt) {
      sum = (sum + 0x9e3779b9) >>> 0;
      a = (a + mix(b, sum, s[0], s[1])) >>> 0;
      b = (b + mix(a, sum, s[2], s[3])) >>> 0;
    } else {
      b = (b - mix(a, sum, s[2], s[3])) >>> 0;
      a = (a - mix(b, sum, s[0], s[1])) >>> 0;
      sum = (sum - 0x9e3779b9) >>> 0;
    }
  }
  return [a, b];
}

/** Also how a wrong seed set is told apart: its output lands outside any writable region. */
const GBA_RAM = [[0x02000000, 0x40000], [0x03000000, 0x8000], [0x04000000, 0x400], [0x05000000, 0x400], [0x06000000, 0x18000], [0x07000000, 0x400], [0x0e000000, 0x10000]];
const gbaRam = (address: number) => GBA_RAM.some(([base, size]) => address >= base && address < base + size);

function ramWrite(address: number, value: number, width: Width): Decoded {
  if (!gbaRam(address) || address % (width / 8)) fail(`Address ${hex(address, 8)} is not a writable ${width}-bit location (wrong code type?).`);
  return { address, value, width, rom: false };
}

const romWrite = (offset: number, value: number): Decoded => ({ address: 0x08000000 + offset * 2, value: value & 0xffff, width: 16, rom: true });

function decodeV1(lines: [number, number][]): Decoded[] {
  return lines.map(([op1, op2]) => {
    if (op1 === 0xdeadface) fail('This code changes the encryption seeds (DEADFACE), which is not supported.');
    if (op2 === 0x001dc0de) fail('This is a game ID (enabler) line, not a memory write.');
    const type = op1 >>> 28;
    if (type === 6) {
      if (op1 & 0x0f000000 || op2 > 0xffff) fail('Not a GameShark ROM patch (wrong version?).');
      return romWrite(op1 & 0xffffff, op2);
    }
    if (type > 2) fail('Hook, button, list and conditional GameShark lines cannot be turned into memory writes.');
    const width = (8 << type) as Width;
    if (op2 > maxOf(width)) fail(`Not a ${width}-bit GameShark write (wrong version?).`);
    return ramWrite(op1 & 0x0fffffff, op2, width);
  });
}

const MAX_FILL = 256;

function decodeV3(lines: [number, number][]): Decoded[] {
  const out: Decoded[] = [];
  for (let i = 0; i < lines.length; i++) {
    const [op1, op2] = lines[i];
    if (op1 === 0xdeadface) fail('This code changes the encryption seeds (DEADFACE), which is not supported.');
    if (op2 === 0x001dc0de) fail('This is a game ID (enabler) line, not a memory write.');
    if (op1 === 0) {
      const next = lines[++i];
      if (![0x18, 0x1a, 0x1c, 0x1e].includes(op2 >>> 24) || !next) fail('This Action Replay special code cannot be turned into a memory write.');
      out.push(romWrite(op2 & 0xffffff, next![0]));
      continue;
    }
    if (op1 >>> 24 === 0xc4) fail('This is a hook (master) line, not a memory write.');
    if (op1 & 0x38000000) fail('Conditional Action Replay codes cannot be turned into memory writes.');
    if (op1 >>> 30) fail('Pointer, add and I/O Action Replay codes cannot be turned into memory writes.');
    const bytes = 1 << ((op1 & 0x06000000) >>> 25);
    if (bytes > 4) fail('Not an Action Replay v3 write (wrong version?).');
    const width = (bytes * 8) as Width;
    const count = width === 32 ? 1 : (op2 >>> width) + 1;
    if (out.length + count > MAX_FILL) fail(`This code fills more than ${MAX_FILL} locations.`);
    const address = ((op1 & 0xfffff) | ((op1 << 4) & 0x0f000000)) >>> 0;
    for (let k = 0; k < count; k++) out.push(ramWrite(address + k * bytes, (op2 & maxOf(width)) >>> 0, width));
  }
  return out;
}

function decodeBreaker(lines: [number, number][]): Decoded[] {
  if (lines.some(([op1]) => op1 >>> 28 === 9)) fail('Encrypted CodeBreaker codes (type 9 seed line) are not supported.');
  return lines.map(([op1, op2]) => {
    const type = op1 >>> 28;
    if (type !== 3 && type !== 8) fail('Only CodeBreaker 8-bit (3) and 16-bit (8) writes can be turned into memory writes.');
    if (type === 3 && op2 > 0xff) fail('A CodeBreaker 8-bit write takes 00YY.');
    return ramWrite(op1 & 0x0fffffff, op2, type === 3 ? 8 : 16);
  });
}

// ---- decode / encode ----

function gbaLines(tokens: string[], second: 4 | 8): [number, number][] {
  const joined = tokens.join('');
  const size = 8 + second;
  const ok = joined.length % size === 0 && /^[0-9A-F]+$/.test(joined) && tokens.every((t) => t.length === 8 || t.length === second || t.length === size);
  if (!ok) fail(`Each line must be 8 and ${second} hex digits.`);
  return Array.from({ length: joined.length / size }, (_, i) => [
    parseInt(joined.slice(i * size, i * size + 8), 16), parseInt(joined.slice(i * size + 8, (i + 1) * size), 16),
  ]);
}

/** Game Boy packs write one code as "208+60A+E6E": rejoin the three-digit groups. */
export function gbCodes(tokens: string[]): string[] {
  if (!tokens.every((t) => t.length === 3)) return tokens;
  const size = tokens.length % 3 === 0 ? 3 : 2;
  return Array.from({ length: Math.ceil(tokens.length / size) }, (_, i) => tokens.slice(i * size, (i + 1) * size).join('-'));
}

function decodeRaw(system: CheatSystem, code: string): Decoded {
  const m = /^([0-9A-F]{1,8})(?:\?([0-9A-F]{2,8}))?:([0-9A-F]{2}|[0-9A-F]{4}|[0-9A-F]{8})$/.exec(code);
  if (!m) fail(`"${code}" is not address:value or address?compare:value in hex.`);
  const [, a, c, v] = m!;
  const address = parseInt(a, 16);
  if (address >= 16 ** busDigits(system)) fail(`Address ${a} is outside this console's bus.`);
  const width = (v.length * 4) as Width;
  const compare = c === undefined ? undefined : parseInt(c, 16);
  if (compare !== undefined && compare > maxOf(width)) fail('The compare value is wider than the value.');
  return write(system, address, parseInt(v, 16), width, compare);
}

/** Accepts one code or several joined by '+', spaces or newlines. Throws rather than decode part of a code. */
export function decode(system: CheatSystem, format: CheatFormat, code: string): Decoded[] {
  if (code.length > 4096) fail('Code is too long.');
  if (!formatsFor(system).some((f) => f.id === format)) fail(`${LABELS[format] ?? format} codes are not used on this console.`);
  const tokens = code.toUpperCase().split(/[\s+;,]+/).filter(Boolean);
  if (!tokens.length) fail('Enter a code.');
  if (format === 'raw') return tokens.map((t) => decodeRaw(system, t));
  if (format === 'codebreaker') return decodeBreaker(gbaLines(tokens, 4));
  if (format === 'gameshark-v1' || format === 'par-v3') {
    const lines = gbaLines(tokens, 8).map(([a, b]) => tea(format, a, b, false));
    return format === 'par-v3' ? decodeV3(lines) : decodeV1(lines);
  }
  if (format === 'gg') {
    if (system === 'nes') return tokens.map(decodeNesGg);
    if (system === 'snes') return tokens.map(decodeSnesGg);
    return gbCodes(tokens).map(decodeGbGg);
  }
  return tokens.map((t) => {
    if (format === 'gameshark') {
      if (!/^[0-9A-F]{8}$/.test(t)) fail(`"${t}" is not a GameShark code (8 hex digits).`);
      const n = parseInt(t, 16);
      const address = ((n & 0xff) << 8) | ((n >> 8) & 0xff);
      if (n >>> 24 !== 1) fail(`GameShark type ${t.slice(0, 2)} selects a RAM bank, which cannot be represented here; only type 01 is supported.`);
      if (address < 0x8000) fail('GameShark codes write RAM; this address is ROM.');
      return write(system, address, (n >>> 16) & 0xff);
    }
    const digits = system === 'nes' ? 6 : 8;
    if (t.length !== digits || !/^[0-9A-F]+$/.test(t)) fail(`"${t}" is not a Pro Action Replay code (${digits} hex digits).`);
    const n = parseInt(t, 16);
    return write(system, Math.floor(n / 256), n % 256);
  });
}

function encodeOne(system: CheatSystem, format: CheatFormat, d: Decoded): string {
  const { address, value, width, compare } = d;
  const whole = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n <= max;
  if (!whole(address, 16 ** busDigits(system) - 1)) fail('The address is outside this console\'s bus.');
  if (!whole(value, maxOf(width)) || (compare !== undefined && !whole(compare, maxOf(width)))) fail(`The value does not fit ${width} bits.`);
  const rom = isRom(system, address);
  if (compare !== undefined && format !== 'gg' && format !== 'raw') fail(`${LABELS[format]} codes cannot carry a compare value.`);
  if (format === 'raw') return `${hex(address, busDigits(system))}${compare === undefined ? '' : `?${hex(compare, width / 4)}`}:${hex(value, width / 4)}`;
  if (width !== 8 && system !== 'gba') fail(`${LABELS[format]} codes write one byte; split wider values.`);
  if (format === 'gg') {
    if (!rom) fail('Game Genie only patches ROM; this address is RAM. Use a raw or RAM cheat format.');
    return system === 'nes' ? encodeNesGg(d) : system === 'snes' ? encodeSnesGg(d) : encodeGbGg(d);
  }
  if (format === 'par') return hex(address, system === 'nes' ? 4 : 6) + hex(value, 2);
  if (format === 'gameshark') {
    if (rom) fail('GameShark writes RAM; this address is ROM. Use Game Genie.');
    return `01${hex(value, 2)}${hex(address & 0xff, 2)}${hex(address >> 8, 2)}`;
  }
  if (format === 'codebreaker') {
    if (rom) fail('CodeBreaker writes here are RAM only; this address is ROM.');
    if (width === 32) fail('CodeBreaker has no 32-bit write.');
    ramWrite(address, value, width);
    return `${hex((width === 8 ? 0x30000000 : 0x80000000) + address, 8)} ${hex(value, 4)}`;
  }
  const sealed = format as Sealed;
  const seal = (a: number, b: number) => tea(sealed, a >>> 0, b >>> 0, true).map((n) => hex(n, 8)).join(' ');
  if (rom) {
    if (width !== 16 || address % 2 || address >= 0x0a000000) fail('A ROM patch must be an aligned 16-bit value in ROM.');
    const offset = (address - 0x08000000) / 2;
    return sealed === 'par-v3' ? `${seal(0, 0x18000000 + offset)}+${seal(value, 0)}` : seal(0x60000000 + offset, value);
  }
  ramWrite(address, value, width);
  if (sealed === 'gameshark-v1') return seal((width >> 4) * 0x10000000 + address, value);
  if (address & 0x00f00000) fail('Action Replay v3 cannot express this address.');
  const size = width === 8 ? 0 : width === 16 ? 1 : 2;
  return seal(size * 0x02000000 + ((address >>> 4) & 0x00f00000) + (address & 0xfffff), value);
}

/** Several writes become one code joined by '+'. Throws when the format cannot express a write. */
export function encode(system: CheatSystem, format: CheatFormat, decoded: Decoded | Decoded[]): string {
  if (!formatsFor(system).some((f) => f.id === format)) fail(`${LABELS[format] ?? format} codes are not used on this console.`);
  return [decoded].flat().map((d) => encodeOne(system, format, d)).join('+');
}
