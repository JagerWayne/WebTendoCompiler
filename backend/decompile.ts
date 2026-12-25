import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { decodeTile, tileBytes, tileColours, type TileFormat } from '../shared/tiles';
import { BUILDS, CLASSIC, PROJECTS, requireTool, ROOT, ROM_EXT, run, type ClassicSystem, type Log } from './common';
import { compile, gbaChecksum } from './compile';
import { disasmGba } from './disasm-gba';
import { disasmSnes } from './disasm-snes';

export type Header = { system: ClassicSystem; fields: Record<string, string | number | boolean> };

const ascii = (b: Uint8Array) => String.fromCharCode(...b).replace(/[^\x20-\x7e]/g, '').trim();
const kb = (n: number) => `${n / 1024} KB`;
const bad = (msg: string) => new Error(`Corrupt or unsupported ROM: ${msg}`);
const GB_LOGO = [0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b];

function snesBase(rom: Uint8Array): number | null {
  let best: number | null = null;
  let top = 1;
  for (const base of [0x7fc0, 0xffc0, 0x40ffc0]) {
    if (rom.length < base + 64) continue;
    const word = (o: number) => rom[base + o] | (rom[base + o + 1] << 8);
    let score = 0;
    if ((word(0x1c) ^ word(0x1e)) === 0xffff) score += 4;
    if (ascii(rom.subarray(base, base + 21)).length > 4) score += 1;
    if ((rom[base + 0x15] & 0x01) === (base === 0x7fc0 ? 0 : 1)) score += 1;
    if (word(0x3c) >= 0x8000) score += 2;
    if (score > top) [best, top] = [base, score];
  }
  return best;
}

/** Identifies the console from magic bytes, falling back to the extension, and parses the header. */
export function parseRom(rom: Uint8Array, name: string): Header {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  if (rom.length < 0x150) throw bad('file is too small');

  if (ascii(rom.subarray(0, 3)) === 'NES' && rom[3] === 0x1a) {
    const [prg, chr, f6, f7] = [rom[4] * 16384, rom[5] * 8192, rom[6], rom[7]];
    const trainer = !!(f6 & 4);
    if (!prg || rom.length < 16 + (trainer ? 512 : 0) + prg + chr) throw bad('NES file is shorter than its header says');
    return {
      system: 'nes',
      fields: {
        mapper: (f6 >> 4) | (f7 & 0xf0), prgRom: kb(prg), chrRom: chr ? kb(chr) : 'CHR RAM',
        mirroring: f6 & 1 ? 'vertical' : 'horizontal', battery: !!(f6 & 2), trainer, region: rom[9] & 1 ? 'PAL' : 'NTSC',
      },
    };
  }
  if (ext === 'nes') throw bad('missing the iNES "NES" signature');

  if (GB_LOGO.every((b, i) => rom[0x104 + i] === b)) {
    const cgb = !!(rom[0x143] & 0x80);
    let sum = 0;
    for (let i = 0x134; i < 0x14d; i++) sum = (sum - rom[i] - 1) & 0xff;
    return {
      system: cgb ? 'gbc' : 'gb',
      fields: {
        title: ascii(rom.subarray(0x134, cgb ? 0x13f : 0x144)), cartridgeType: rom[0x147],
        romSize: kb(32768 << rom[0x148]), sramSize: kb([0, 2048, 8192, 32768, 131072, 65536][rom[0x149]] ?? 0),
        region: rom[0x14a] ? 'World' : 'Japan', headerChecksumOk: sum === rom[0x14d],
      },
    };
  }

  if (rom[0xb2] === 0x96) {
    return {
      system: 'gba',
      fields: {
        title: ascii(rom.subarray(0xa0, 0xac)), gameCode: ascii(rom.subarray(0xac, 0xb0)),
        maker: ascii(rom.subarray(0xb0, 0xb2)), version: rom[0xbc], romSize: kb(rom.length),
        headerChecksumOk: gbaChecksum(rom) === rom[0xbd],
      },
    };
  }

  const body = rom.length % 1024 === 512 ? rom.subarray(512) : rom;
  const base = ext === 'sfc' || ext === 'smc' ? snesBase(body) : null;
  if (base !== null) {
    let sum = 0;
    for (const b of body) sum = (sum + b) & 0xffff;
    return {
      system: 'snes',
      fields: {
        title: ascii(body.subarray(base, base + 21)), mapping: base === 0x7fc0 ? 'LoROM' : base === 0xffc0 ? 'HiROM' : 'ExHiROM',
        romSize: kb(body.length), sramSize: body[base + 0x18] ? kb(1024 << body[base + 0x18]) : 'none',
        region: body[base + 0x19], copierHeader: body !== rom,
        checksumOk: sum === (body[base + 0x1e] | (body[base + 0x1f] << 8)),
      },
    };
  }
  throw bad(`no recognised ${CLASSIC.map((s) => ROM_EXT[s]).join('/')} header`);
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4);
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

export function tileSheetPng(data: Uint8Array, format: TileFormat): Buffer {
  const count = Math.max(1, Math.min(4096, Math.ceil(data.length / tileBytes(format))));
  const width = 128;
  const height = Math.ceil(count / 16) * 8;
  const raw = Buffer.alloc((width + 1) * height);
  for (let t = 0; t < count; t++) {
    const px = decodeTile(data, t * tileBytes(format), format);
    for (let i = 0; i < 64; i++)
      raw[(((t / 16) | 0) * 8 + (i >> 3)) * (width + 1) + 1 + (t % 16) * 8 + (i & 7)] = (px[i] * 255) / (tileColours(format) - 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit greyscale
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const bytesLine = (b: Uint8Array) => {
  const out: string[] = [];
  for (let i = 0; i < b.length; i += 16) out.push('    .byte ' + [...b.subarray(i, i + 16)].map((v) => '$' + v.toString(16).padStart(2, '0')).join(', '));
  return out.join('\n') + '\n';
};

async function disasmNes(rom: Uint8Array, dir: string, log: Log) {
  const tools = requireTool('nes');
  const trainer = rom[6] & 4 ? 512 : 0;
  const prg = rom[4] * 16384;
  const banks = rom[4];
  const prgStart = 16 + trainer;
  const memory = ['    HEADER: start = $0000, size = $' + prgStart.toString(16) + ', file = %O, fill = yes;'];
  const segments = ['    HEADER: load = HEADER, type = ro;'];
  writeFileSync(join(dir, 'header.s'), '.segment "HEADER"\n' + bytesLine(rom.subarray(0, prgStart)));
  for (let i = 0; i < banks; i++) {
    const org = i === banks - 1 ? 0xc000 : 0x8000;
    const bin = `prg${i}.bin`;
    writeFileSync(join(dir, bin), rom.subarray(prgStart + i * 16384, prgStart + (i + 1) * 16384));
    const vectors = i === banks - 1 ? 'RANGE { start $FFFA; end $FFFF; type addrtable; name "VECTORS"; };\n' : '';
    writeFileSync(join(dir, `prg${i}.info`), `GLOBAL { inputname "${bin}"; outputname "prg${i}.s"; startaddr $${org.toString(16)}; cpu "6502"; comments 4; };\n${vectors}`);
    if ((await run([join(tools.dir, 'da65.exe'), '-i', `prg${i}.info`], dir, log)) !== 0) throw new Error('da65 failed');
    writeFileSync(join(dir, `prg${i}.s`), `.segment "PRG${i}"\n` + readFileSync(join(dir, `prg${i}.s`), 'utf8'));
    memory.push(`    PRG${i}: start = $${org.toString(16)}, size = $4000, file = %O;`);
    segments.push(`    PRG${i}: load = PRG${i}, type = ro;`);
  }
  const chr = rom.subarray(prgStart + prg, prgStart + prg + rom[5] * 8192);
  const rest = rom.subarray(prgStart + prg + chr.length);
  const data: [string, Uint8Array][] = [['chr', chr], ['extra', rest]];
  for (const [name, bytes] of data) {
    if (!bytes.length) continue;
    writeFileSync(join(dir, `${name}.bin`), bytes);
    writeFileSync(join(dir, `${name}.s`), `.segment "${name.toUpperCase()}"\n    .incbin "${name}.bin"\n`);
    memory.push(`    ${name.toUpperCase()}: start = $0000, size = $${bytes.length.toString(16)}, file = %O;`);
    segments.push(`    ${name.toUpperCase()}: load = ${name.toUpperCase()}, type = ro;`);
  }
  writeFileSync(join(dir, 'nes.cfg'), `MEMORY {\n${memory.join('\n')}\n}\nSEGMENTS {\n${segments.join('\n')}\n}\n`);
  return { graphics: chr.length ? chr : rom.subarray(prgStart), format: '2bpp-nes' as const };
}

async function disasmGb(rom: Uint8Array, dir: string, system: ClassicSystem, log: Log) {
  requireTool(system);
  const python = join(ROOT, 'runtime', 'python', 'python.exe');
  writeFileSync(join(dir, 'original.bin'), rom);
  const script = join(ROOT, 'toolchain', 'gb', 'mgbdis', 'mgbdis.py');
  const code = await run([python, script, 'original.bin', '--output-dir', '.', '--overwrite'], dir, log, 180_000);
  if (code !== 0) throw new Error('mgbdis failed');
  return { graphics: rom, format: '2bpp-gb' as const };
}

export type DecompileResult = { project: string; header: Header; roundTrip: boolean; url: string };

export async function decompile(rom: Uint8Array, name: string, log: Log): Promise<DecompileResult> {
  const header = parseRom(rom, name);
  const { system } = header;
  const stem = name.replace(/\.[^.]*$/, '').replace(/[^\w-]+/g, '_').slice(0, 40) || 'rom';
  let project = `${stem}-${system}-disasm`;
  for (let n = 2; existsSync(join(PROJECTS, project)); n++) project = `${stem}-${system}-disasm-${n}`;
  const dir = join(PROJECTS, project);
  mkdirSync(dir, { recursive: true });

  log(`Detected ${system.toUpperCase()}. Disassembling...`);
  // Every disassembled project keeps the whole original ROM under this name (used by on-demand pseudocode).
  writeFileSync(join(dir, `original.${ROM_EXT[system]}`), rom);
  const { graphics, format } =
    system === 'nes' ? await disasmNes(rom, dir, log)
    : system === 'snes' ? disasmSnes(rom, dir, header)
    : system === 'gba' ? await disasmGba(rom, dir, log)
    : await disasmGb(rom, dir, system, log);

  writeFileSync(join(dir, 'header.json'), JSON.stringify(header, null, 2));
  writeFileSync(join(dir, 'project.json'), JSON.stringify({ system, nofix: true, tiles: format }, null, 2));
  writeFileSync(join(dir, 'tiles.png'), tileSheetPng(graphics, format));

  log('Rebuilding to compare with the original...');
  const built = await compile({ system, projectDir: dir }, log);
  const roundTrip = built.ok && Buffer.from(rom).equals(readFileSync(join(BUILDS, built.jobId, built.rom!)));
  // Keep the uploaded ROM beside the rebuild so the browser can play it.
  const played = `original.${ROM_EXT[system]}`;
  writeFileSync(join(BUILDS, built.jobId, played), rom);
  log(roundTrip ? 'Rebuild is byte-identical to the original.' : 'Rebuild differs from the original: edit with care.', roundTrip ? 'out' : 'err');

  return { project, header, roundTrip, url: `/builds/${built.jobId}/${played}` };
}
