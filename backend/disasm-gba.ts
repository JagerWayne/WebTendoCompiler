// Assemblable GBA disassembly: trace code from the entry point and pointers, let objdump name the
// instructions that were reached, then assemble the result and demote whatever does not match to data.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { requireTool, run, type Log } from './common';

const BASE = 0x08000000;
const WINDOW = 0x8000; // bytes of ROM per source file, so the editor stays responsive
const INLINE = 64; // longer data runs are pulled from assets.bin

// What each ROM byte is. "Start" kinds begin an instruction, "cont" kinds are its remaining bytes.
const DATA = 0, THUMB = 1, ARM = 2, THUMB_CONT = 3, ARM_CONT = 4, POOL = 5;
type Arch = 'thumb' | 'arm';

const hex = (v: number, n = 8) => v.toString(16).padStart(n, '0');
const sext = (v: number, bits: number) => (v << (32 - bits)) >> (32 - bits);

function analyse(rom: Uint8Array) {
  const size = rom.length & ~3;
  const view = new DataView(rom.buffer, rom.byteOffset, rom.byteLength);
  const half = (o: number) => view.getUint16(o, true);
  const word = (o: number) => view.getUint32(o, true);
  const kind = new Uint8Array(rom.length);
  const functions = new Map<number, Arch>([[0, 'arm']]); // offset -> mode
  const branches = new Set<number>(); // offsets reached by a branch
  const queue: [number, Arch][] = [[0, 'arm']];
  const inRom = (o: number) => o >= 0 && o + 2 <= size;

  const call = (o: number, arch: Arch) => {
    if (!inRom(o) || o % (arch === 'arm' ? 4 : 2)) return;
    if (!functions.has(o)) functions.set(o, arch);
    queue.push([o, arch]);
  };
  const jump = (o: number, arch: Arch) => {
    if (!inRom(o)) return;
    branches.add(o);
    queue.push([o, arch]);
  };
  // An odd ROM address in a literal pool is a pointer to a Thumb function.
  const literal = (o: number): number | undefined => {
    if (o < 0 || o + 4 > size || kind.subarray(o, o + 4).some((k) => k !== DATA && k !== POOL)) return;
    kind.fill(POOL, o, o + 4);
    const v = word(o);
    if (v & 1 && v >= BASE + 0xc0 && v < BASE + size) call(v - 1 - BASE, 'thumb');
    return v;
  };

  const trace = (start: number, arch: Arch) => {
    const regs = new Map<number, number>(); // constants loaded so far, to follow "bx rN"
    for (let o = start; inRom(o); ) {
      if (arch === 'thumb') {
        if (kind[o] !== DATA) return;
        const h = half(o);
        if (h >= 0xf000 && h < 0xf800) {
          if (o + 4 > size || (half(o + 2) & 0xf800) !== 0xf800 || kind[o + 2] !== DATA) return;
          kind[o] = THUMB;
          kind.fill(THUMB_CONT, o + 1, o + 4);
          call(o + 4 + (sext(h & 0x7ff, 11) << 12) + ((half(o + 2) & 0x7ff) << 1), 'thumb');
          o += 4;
          continue;
        }
        // Undefined, a stray BL half, or a Thumb-2 IT, which makes objdump add conditions to what follows.
        if ((h & 0xff00) === 0xde00 || h >= 0xe800 || ((h & 0xff00) === 0xbf00 && h & 15)) return;
        kind[o] = THUMB;
        kind[o + 1] = THUMB_CONT;
        if ((h & 0xf000) === 0xd000 && (h & 0x0f00) !== 0x0f00) jump(o + 4 + sext(h & 0xff, 8) * 2, arch);
        else if ((h & 0xf800) === 0xe000) return jump(o + 4 + sext(h & 0x7ff, 11) * 2, arch);
        else if ((h & 0xf800) === 0x4800) {
          const v = literal(((o + 4) & ~3) + (h & 0xff) * 4);
          if (v !== undefined) regs.set((h >> 8) & 7, v);
        } else if ((h & 0xff80) === 0x4700) {
          const v = regs.get((h >> 3) & 15);
          if (v !== undefined && !(v & 1)) call(v - BASE, 'arm');
          return;
        } else if ((h & 0xff00) === 0xbd00 || (h & 0xff87) === 0x4687 || (h & 0xff87) === 0x4487) return;
        o += 2;
      } else {
        if (o + 4 > size || kind.subarray(o, o + 4).some((k) => k !== DATA)) return;
        const w = word(o);
        const always = w >>> 28 === 14;
        if (w >>> 28 === 15 || (w & 0x0e000010) === 0x06000010) return;
        kind[o] = ARM;
        kind.fill(ARM_CONT, o + 1, o + 4);
        const d = (w >> 12) & 15;
        if ((w & 0x0e000000) === 0x0a000000) {
          const target = o + 8 + sext(w & 0xffffff, 24) * 4;
          if (w & 0x01000000) call(target, arch);
          else {
            jump(target, arch);
            if (always) return;
          }
        } else if ((w & 0x0ffffff0) === 0x012fff10) {
          const v = regs.get(w & 15);
          if (v !== undefined && v >= BASE) call((v & ~1) - BASE, v & 1 ? 'thumb' : 'arm');
          if (always) return;
        } else if ((w & 0x0f7f0000) === 0x051f0000) {
          const v = literal(o + 8 + (w & 0x00800000 ? 1 : -1) * (w & 0xfff));
          if (v !== undefined) regs.set(d, v);
          if (d === 15 && always) return;
        } else if ((w & 0x0fff0000) === 0x028f0000) {
          const rot = ((w >> 8) & 15) * 2;
          regs.set(d, BASE + o + 8 + (((w & 0xff) >>> rot) | ((w & 0xff) << (32 - rot))));
        } else if (always && ((w & 0x0c00f000) === 0x0000f000 || (w & 0x0e108000) === 0x08108000)) return;
        o += 4;
      }
    }
  };
  const drain = () => {
    while (queue.length) trace(...queue.pop()!);
  };
  drain();
  // Function pointer tables: odd ROM pointers that land on "push {..., lr}".
  for (let o = 0xc0; o + 4 <= size; o += 4) {
    const v = word(o);
    if (v & 1 && v >= BASE + 0xc0 && v < BASE + size && rom[v - BASE] === 0xb5) call(v - 1 - BASE, 'thumb');
  }
  drain();
  return { kind, functions, branches };
}

export async function disasmGba(rom: Uint8Array, dir: string, log: Log) {
  const tools = requireTool('gba');
  const tool = (n: string) => join(tools.dir, `arm-none-eabi-${n}.exe`);
  const view = new DataView(rom.buffer, rom.byteOffset, rom.byteLength);
  const { kind, functions, branches } = analyse(rom);

  // objdump sees the ROM with everything but the traced instructions zeroed, so it cannot lose alignment.
  const text = new Map<number, string>();
  for (const arch of ['thumb', 'arm'] as const) {
    const [start, cont] = arch === 'thumb' ? [THUMB, THUMB_CONT] : [ARM, ARM_CONT];
    let end = 0;
    const masked = rom.map((b, i) => (kind[i] === start || kind[i] === cont ? ((end = i + 1), b) : 0));
    if (!end) continue;
    writeFileSync(join(dir, 'masked.tmp'), masked.subarray(0, (end + 3) & ~3));
    const args = ['-D', '-b', 'binary', '-marm', `--adjust-vma=${BASE}`, ...(arch === 'thumb' ? ['-Mforce-thumb'] : []), 'masked.tmp'];
    const code = await run([tool('objdump'), ...args], dir, (l, s) => {
      if (s !== 'out') return void log(l, s);
      const m = l.match(/^\s*([0-9a-f]+):\t[0-9a-f ]+\t(.*)$/);
      const o = m ? parseInt(m[1], 16) - BASE : -1;
      if (m && kind[o] === start) text.set(o, m[2].replace(/\s*[@;].*$/, '').replace(/\t/g, ' ').trim());
    }, 180_000);
    if (code !== 0) throw new Error('objdump failed');
  }
  rmSync(join(dir, 'masked.tmp'), { force: true });

  const isStart = (o: number, arch: Arch) => kind[o] === (arch === 'thumb' ? THUMB : ARM);
  const name = (o: number) => (o === 0 ? '_start' : `${functions.has(o) ? 'sub' : 'loc'}_${hex(BASE + o)}`);
  const labelled = new Set<number>([...functions.keys(), ...branches].filter((o) => kind[o] === THUMB || kind[o] === ARM));
  const pools = new Set<number>();
  for (let o = 0; o < rom.length; o += 4) if (kind[o] === POOL) pools.add(o);

  const windowOf = (o: number) => o - (o % WINDOW);
  const demoted = new Set<number>();
  const owners = new Map<string, number[]>(); // file -> ROM offset of each source line

  /** The instruction at o as assembler text, or null if it has to stay data. */
  const instruction = (o: number): string | null => {
    let asm = text.get(o);
    const arch: Arch = kind[o] === THUMB ? 'thumb' : 'arm';
    const length = arch === 'arm' ? 4 : rom[o + 1] >= 0xf0 && rom[o + 1] < 0xf8 ? 4 : 2;
    if (!asm || demoted.has(o) || /UNDEFINED|UNPREDICTABLE|^\./.test(asm) || windowOf(o) !== windowOf(o + length - 1)) return null;
    const branch = asm.match(/^(bl?(?:eq|ne|cs|cc|mi|pl|vs|vc|hi|ls|ge|lt|gt|le|al)?(?:\.n)?) 0x([0-9a-f]+)$/);
    if (branch) {
      const target = parseInt(branch[2], 16) - BASE;
      return isStart(target, arch) && labelled.has(target) ? `${branch[1]} ${name(target)}` : null;
    }
    const load = asm.match(/\[pc(?:, #(-?\d+))?\]/);
    if (load) {
      const target = (arch === 'thumb' ? (o + 4) & ~3 : o + 8) + Number(load[1] ?? 0);
      // A label only within one file; further away the numeric form already assembles exactly.
      if (pools.has(target) && windowOf(target) === windowOf(o)) asm = asm.replace(load[0], `pool_${hex(BASE + target)}`);
    }
    return asm;
  };

  const emit = () => {
    const files: string[] = [];
    const header = (start: number, file: string) => {
      const lines = ['.syntax unified', `.section .rom.${hex(start)}, "ax", %progbits`];
      files.push(file);
      owners.set(file, lines.map(() => -1));
      return lines;
    };
    const busy = (w: number) => kind.subarray(w, w + WINDOW).some((k) => k !== DATA);
    for (let start = 0; start < rom.length; ) {
      if (!busy(start)) {
        let end = start + WINDOW;
        while (end < rom.length && !busy(end)) end += WINDOW;
        const file = `data_${hex(start)}.s`;
        const lines = header(start, file);
        lines.push(`.incbin "assets.bin", 0x${start.toString(16)}, 0x${(Math.min(end, rom.length) - start).toString(16)}`);
        writeFileSync(join(dir, file), lines.join('\n') + '\n');
        start = end;
        continue;
      }
      const end = Math.min(rom.length, start + WINDOW);
      const file = `text_${hex(start)}.s`;
      const lines = header(start, file);
      const owner = owners.get(file)!;
      const add = (line: string, o = -1) => (lines.push(line), owner.push(o));
      let mode: Arch | '' = '';
      const setMode = (m: Arch) => {
        if (mode !== m) add(m === 'thumb' ? '.thumb' : '.arm'), (mode = m);
      };
      for (let o = start; o < end; ) {
        if (kind[o] === THUMB || kind[o] === ARM) {
          const arch: Arch = kind[o] === THUMB ? 'thumb' : 'arm';
          setMode(arch);
          if (labelled.has(o)) {
            add(`.global ${name(o)}`);
            add(arch === 'thumb' ? '.thumb_func' : `.type ${name(o)}, %function`);
            add(`${name(o)}:`, o);
          }
          const asm = instruction(o);
          const length = arch === 'arm' ? 4 : rom[o + 1] >= 0xf0 && rom[o + 1] < 0xf8 && o + 4 <= end ? 4 : 2;
          if (asm) add(`    ${asm}`, o);
          else {
            const raw = arch === 'arm' ? `.word 0x${hex(view.getUint32(o, true))}`
              : `.hword ${Array.from({ length: length / 2 }, (_, i) => `0x${hex(view.getUint16(o + i * 2, true), 4)}`).join(', ')}`;
            add(`    ${raw.padEnd(28)}@ ${text.get(o) ?? 'data'}`, o);
          }
          o += length;
        } else if (kind[o] === POOL && pools.has(o) && o + 4 <= end) {
          const v = view.getUint32(o, true);
          add(`.global pool_${hex(BASE + o)}`);
          add(`pool_${hex(BASE + o)}:`, o);
          const target = (v & ~1) - BASE;
          // A pointer to a known function becomes its name, so it still works after code moves.
          const symbolic = !demoted.has(o) && functions.has(target) && labelled.has(target) && (v & 1) === (functions.get(target) === 'thumb' ? 1 : 0);
          add(`    .word ${symbolic ? name(target) : `0x${hex(v)}`}`, o);
          o += 4;
        } else {
          let next = o + 1;
          while (next < end && kind[next] !== THUMB && kind[next] !== ARM && !pools.has(next)) next++;
          if (next - o > INLINE) add(`    .incbin "assets.bin", 0x${o.toString(16)}, 0x${(next - o).toString(16)}`, o);
          else {
            for (let p = o; p < next; ) {
              const step = p % 4 === 0 && p + 4 <= next ? 4 : p % 2 === 0 && p + 2 <= next ? 2 : 1;
              const value = step === 4 ? view.getUint32(p, true) : step === 2 ? view.getUint16(p, true) : rom[p];
              add(`    ${step === 4 ? '.word' : step === 2 ? '.hword' : '.byte'} 0x${hex(value, step * 2)}`, p);
              p += step;
            }
          }
          o = next;
        }
      }
      writeFileSync(join(dir, file), lines.join('\n') + '\n');
      start = end;
    }
    return files;
  };

  writeFileSync(join(dir, 'assets.bin'), rom);
  writeFileSync(join(dir, 'gba.ld'), 'ENTRY(_start)\nMEMORY {\n    ROM (rx) : ORIGIN = 0x08000000, LENGTH = 32M\n}\nSECTIONS {\n    .text : { KEEP(*(SORT_BY_NAME(.rom.*))) } > ROM\n}\n');

  // The instruction starting at or before a ROM offset.
  const startOf = (o: number) => {
    while (o > 0 && (kind[o] === THUMB_CONT || kind[o] === ARM_CONT || (kind[o] === POOL && !pools.has(o)))) o--;
    return o;
  };

  log(`Traced ${functions.size} functions. Assembling to verify...`);
  for (let pass = 1; ; pass++) {
    const files = emit();
    const before = demoted.size;
    const argv = [tool('gcc'), '-mcpu=arm7tdmi', '-mthumb', '-mthumb-interwork', '-nostdlib', '-T', 'gba.ld', '-Wl,--no-warn-rwx-segments', '-o', 'verify.elf', ...files];
    const errors: string[] = [];
    const code = await run(argv, dir, (l, s) => void (s === 'cmd' || errors.push(l)), 180_000);
    if (code !== 0) {
      for (const l of errors) {
        const as = l.match(/((?:text|data)_[0-9a-f]{8}\.s):(\d+): Error/);
        const ld = l.match(/\.rom\.([0-9a-f]{8})\+0x([0-9a-f]+)\)/);
        const o = as ? (owners.get(as[1])?.[Number(as[2]) - 1] ?? -1) : ld ? startOf(parseInt(ld[1], 16) + parseInt(ld[2], 16)) : -1;
        if (o >= 0) demoted.add(o);
      }
    } else {
      if ((await run([tool('objcopy'), '-O', 'binary', 'verify.elf', 'verify.bin'], dir, log)) !== 0) throw new Error('objcopy failed');
      const built = readFileSync(join(dir, 'verify.bin'));
      if (built.equals(Buffer.from(rom))) break;
      if (built.length !== rom.length) errors.push(`rebuilt size ${built.length}, expected ${rom.length}`);
      for (let o = 0; o < rom.length; o++) if (built[o] !== rom[o]) demoted.add(startOf(o));
    }
    // Every pass must demote something new, otherwise the mismatch is not an instruction's fault.
    if (demoted.size === before || pass === 12) throw new Error(`GBA disassembly does not rebuild: ${errors.slice(0, 5).join(' | ') || 'bytes differ'}`);
    log(`Pass ${pass}: kept ${demoted.size - before} more items as raw data.`);
  }
  for (const f of ['verify.elf', 'verify.bin']) rmSync(join(dir, f), { force: true });

  const list = [...functions].filter(([o]) => kind[o] === THUMB || kind[o] === ARM).sort((a, b) => a[0] - b[0]);
  writeFileSync(join(dir, 'functions.json'), JSON.stringify(list.map(([o, arch]) => ({ address: BASE + o, name: name(o), arch }))));
  return { graphics: rom, format: '4bpp-gba' as const };
}
