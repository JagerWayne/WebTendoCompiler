import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { requireTool, ROOT } from './common';
import type { Header } from './decompile';
import { ALSO, DEMOTED, flowTarget, hex, instruction, M16, MODES, START, TARGET, toAddress, toOffset, trace, X16, type Mapping } from './w65816';

// Unreached runs at least this long are pulled straight from the original ROM instead of listed.
const INCBIN_FROM = 64;

export function disasmSnes(rom: Uint8Array, dir: string, header: Header) {
  const copier = header.fields.copierHeader ? 512 : 0;
  const body = rom.subarray(copier);
  const mapping = header.fields.mapping as Mapping;
  const tools = requireTool('snes');
  const { flags, banks, header: at, bankSize } = trace(body, mapping);
  const count = Math.ceil(body.length / bankSize);
  const id = (bank: number) => bank.toString(16).toUpperCase().padStart(2, '0');
  const fileOf = (bank: number) => `bank_${id(bank)}.asm`;
  const bankOf = (off: number) => Math.floor(off / bankSize);
  const label = (off: number) => `L_${toAddress(off, mapping).toString(16).toUpperCase().padStart(6, '0')}`;
  const pcOf = (off: number) => (banks[off] << 16) | (toAddress(off, mapping) & 0xffff);

  // Which instructions are jumped to, and which labels cross files.
  const imports = Array.from({ length: count }, () => new Set<number>());
  const exports = new Set<number>();
  for (let off = 0; off < body.length; off++) {
    if (!(flags[off] & START)) continue;
    const { name, mode } = instruction(body, off, flags[off]);
    const target = flowTarget(body, off, pcOf(off), name, mode);
    const to = target === null ? null : toOffset(target, mapping, body.length);
    if (to === null || !(flags[to] & START)) continue;
    flags[to] |= TARGET;
    if (bankOf(to) !== bankOf(off)) {
      imports[bankOf(off)].add(to);
      exports.add(to);
    }
  }

  /** Assembly for one instruction, using a label where ca65 will produce the very same bytes. */
  function source(off: number, name: string, mode: string, size: number): string | null {
    const target = flowTarget(body, off, pcOf(off), name, mode);
    const to = target === null ? null : toOffset(target, mapping, body.length);
    const known = to !== null && !!(flags[to] & START);
    if (mode === 'rel' || name === 'brl') {
      let d = 0;
      for (let k = size; k >= 1; k--) d = d * 256 + body[off + k];
      d = size === 1 ? (d << 24) >> 24 : (d << 16) >> 16;
      // A label only works when the branch does not wrap around its bank.
      if (known && bankOf(to!) === bankOf(off) && to === off + 1 + size + d) return `${name} ${label(to!)}`;
      if (name === 'brl') return null;
      return `${name} ${d + 2 < 0 ? `*-${-(d + 2)}` : `*+${d + 2}`}`;
    }
    if (mode === 'raw') return null;
    if (known && mode === 'abs') return `${name} .loword(${label(to!)})`;
    if (known) {
      const delta = target! - toAddress(to!, mapping);
      return `${name} f:${label(to!)}${delta ? `${delta < 0 ? '-' : '+'}${hex(Math.abs(delta), 3)}` : ''}`;
    }
    let v = 0;
    for (let k = size; k >= 1; k--) v = v * 256 + body[off + k];
    const arg = mode === 'imm_m' || mode === 'imm_x' ? `#${hex(v, size)}` : MODES[mode][1](hex(v, size));
    return `${name} ${arg}`.trim();
  }

  /** Writes one bank and returns, for each output line, the instruction it came from (or -1). */
  function emit(bank: number): number[] {
    const out: string[] = [];
    const origin: number[] = [];
    const push = (text: string, from = -1) => (out.push(text), origin.push(from));
    const start = bank * bankSize;
    const end = Math.min(body.length, start + bankSize);
    push(`; Bank ${id(bank)}, linked at ${hex(toAddress(start, mapping), 3)}.`);
    push('.p816');
    for (const to of imports[bank]) push(`.import ${label(to)}: far`);
    push(`.segment "BANK${id(bank)}"`);
    push('.a8');
    push('.i8');
    let m = 0;
    let x = 0;
    const list = (from: number, to: number) => [...body.subarray(from, to)].map((b) => hex(b, 1)).join(', ');

    for (let off = start; off < end; ) {
      const f = flags[off];
      if (f & START) {
        const { name, mode, size } = instruction(body, off, f);
        if (f & TARGET) {
          push('');
          if (exports.has(off)) push(`.export ${label(off)}: far`);
          push(`${label(off)}:                      ; M=${f & M16 ? 16 : 8} X=${f & X16 ? 16 : 8}`);
        }
        if (f & ALSO) push('; also reached with other M/X widths; this is the first decoding');
        if ((f & M16) !== m) push((m = f & M16) ? '.a16' : '.a8');
        if ((f & X16) !== x) push((x = f & X16) ? '.i16' : '.i8');
        const text = f & DEMOTED ? null : source(off, name, mode, size);
        const where = `; ${hex(toAddress(off, mapping), 3)}`;
        if (text === null) push(`    .byte ${list(off, off + 1 + size)}  ${where} ${name}`, off);
        else push(`    ${text.padEnd(28)}${where}`, off);
        off += 1 + size;
        continue;
      }
      // Data: up to the next instruction, with the cartridge header kept apart so it stays editable.
      let stop = off + 1;
      while (stop < end && !(flags[stop] & START) && stop !== at && stop !== at + 0x40) stop++;
      if (off === at) push('; Cartridge header and interrupt vectors.');
      const inHeader = off >= at && off < at + 0x40;
      if (!inHeader && stop - off >= INCBIN_FROM)
        push(`    .incbin "original.sfc", ${hex(copier + off, 3)}, ${hex(stop - off, 3)}  ; data at ${hex(toAddress(off, mapping), 3)}`);
      else for (let o = off; o < stop; o += 16) push(`    .byte ${list(o, Math.min(stop, o + 16))}`);
      off = stop;
    }
    writeFileSync(join(dir, fileOf(bank)), out.join('\n') + '\n');
    return origin;
  }

  const origins = Array.from({ length: count }, (_, i) => emit(i));

  const memory: string[] = [];
  const segments: string[] = [];
  const add = (name: string, start: number, size: number) => {
    memory.push(`    ${name}: start = ${hex(start, 3)}, size = ${hex(size, 3)}, file = %O;`);
    segments.push(`    ${name}: load = ${name}, type = ro;`);
  };
  const main = [
    `; ${mapping} ROM, ${count} banks. Code reached from the interrupt vectors is in bank_NN.asm; everything`,
    '; else is data. snes.cfg places the banks in file order. Each .asm file is assembled on its own.',
  ];
  if (copier) {
    main.push('.segment "COPIER"', `    .incbin "original.sfc", 0, ${copier}`);
    add('COPIER', 0, copier);
  }
  writeFileSync(join(dir, 'main.asm'), main.join('\n') + '\n');
  for (let i = 0; i < count; i++) add(`BANK${id(i)}`, toAddress(i * bankSize, mapping), Math.min(bankSize, body.length - i * bankSize));
  writeFileSync(join(dir, 'snes.cfg'), `MEMORY {\n${memory.join('\n')}\n}\nSEGMENTS {\n${segments.join('\n')}\n}\n`);

  demoteMismatches();
  return { graphics: body, format: '4bpp-snes' as const };

  /** Assembles and links; any instruction that does not come out as the original bytes becomes .byte. */
  function demoteMismatches() {
    const tmp = join(dir, '.verify');
    mkdirSync(tmp, { recursive: true });
    const exe = (n: string) => join(tools.dir, n);
    const win = process.env.SystemRoot ?? 'C:\\Windows';
    const sh = (argv: string[]) => {
      const r = Bun.spawnSync(argv, { cwd: dir, env: { SystemRoot: win, PATH: `${tools.dir};${win}\\System32`, TEMP: tmp, TMP: tmp }, timeout: 120_000 });
      return { ok: r.exitCode === 0, text: r.stderr.toString() };
    };
    const sources = ['main.asm', ...origins.map((_, i) => fileOf(i))];
    const stale = new Set(sources);
    try {
      // shortcut: runs synchronously (seconds for an 8 MB ROM); make disasmSnes async if that stalls the UI.
      for (let pass = 0; pass < 4; pass++) {
        const bad = new Set<number>();
        for (const file of [...stale]) {
          const r = sh([exe('ca65.exe'), '--cpu', '65816', '-o', join(tmp, `${file}.o`), file]);
          if (r.ok) stale.delete(file);
          else blame(r.text, bad);
        }
        if (!stale.size) {
          const out = join(tmp, 'out.sfc');
          const r = sh([exe('ld65.exe'), '-C', 'snes.cfg', '-o', out, ...sources.map((f) => join(tmp, `${f}.o`))]);
          if (!r.ok) blame(r.text, bad);
          else {
            const built = readFileSync(out);
            for (let i = 0; i < body.length; i++) {
              if (built[copier + i] === body[i]) continue;
              let o = i;
              while (o > 0 && !(flags[o] & START)) o--;
              bad.add(o);
            }
          }
        }
        let changed = 0;
        for (const off of bad) {
          if (flags[off] & DEMOTED) continue;
          flags[off] |= DEMOTED;
          changed++;
          stale.add(fileOf(bankOf(off)));
        }
        for (const file of stale) {
          const bank = origins.findIndex((_, i) => fileOf(i) === file);
          if (bank >= 0 && changed) origins[bank] = emit(bank);
        }
        // Nothing left to demote: either it matches, or the caller's round-trip check reports the problem.
        if (!changed) break;
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  /** Maps assembler and linker messages back to the instructions on those lines. */
  function blame(messages: string, bad: Set<number>) {
    let found = false;
    for (const m of messages.matchAll(/bank_([0-9A-F]{2})\.asm[:(](\d+)/g)) {
      const off = origins[parseInt(m[1], 16)]?.[Number(m[2]) - 1] ?? -1;
      if (off >= 0) (bad.add(off), (found = true));
    }
    if (!found) console.warn(`SNES disassembly could not be verified:\n${messages.replaceAll(ROOT, '.').slice(0, 2000)}`);
  }
}
