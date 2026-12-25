// Self-check: build every starter template, disassemble each ROM and rebuild it byte for byte.
// Usage: runtime\bun\bun.exe backend\check.ts
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { PLATFORMS } from '../shared/platforms';
import { BUILDS, CLASSIC, isClassic, PROJECTS, ROOT, safeJoin, SYSTEMS, TOOLS } from './common';
import { compile } from './compile';
import { decompile } from './decompile';

let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failed++;
};

for (const evil of ['../x', 'a/../../x', 'C:\\x', '/x', '.hidden', 'a.']) {
  let threw = false;
  try { safeJoin(BUILDS, evil); } catch { threw = true; }
  check(threw, `rejects path ${evil}`);
}

// A few bytes that prove each artifact really is the format its extension claims.
const magic = (at: number, hex: string) => (d: Buffer) => d.subarray(at, at + hex.length / 2).toString('hex') === hex;
const text = (at: number, s: string) => (d: Buffer) => d.toString('latin1', at, at + s.length) === s;
const FORMAT: Record<string, (d: Buffer) => boolean> = {
  pocket: (d) => d.length === 0x8000,
  bin: (d) => d.length === 0x8000,
  z64: magic(0, '80371240'),
  nds: magic(0x15c, '56cf'), // the header's fixed logo checksum, 0xCF56
  vb: (d) => d.length === 0x20000,
  '3dsx': text(0, '3DSX'),
  cia: magic(0, '20200000'),
  dol: magic(0, '00000100'),
  rpx: text(0, '\x7fELF'),
  wuhb: text(0, 'WUHB'),
  nro: text(0x10, 'NRO0'),
};

for (const system of SYSTEMS.filter((s) => !isClassic(s))) {
  const lines: string[] = [];
  const tool = TOOLS[PLATFORMS[system].tool as keyof typeof TOOLS];
  if (!existsSync(tool.marker)) {
    console.log(`SKIP  ${system}: toolchain not installed (setup.bat ${tool.flag})`);
    continue;
  }
  try {
    const built = await compile({ system, projectDir: join(ROOT, 'templates', system) }, (l) => void lines.push(l));
    check(built.ok, `${system}: template builds`);
    if (!built.ok) console.log(lines.slice(-30).join('\n'));
    for (const { name, size } of built.artifacts ?? []) {
      const ok = FORMAT[name.split('.').pop()!]?.(readFileSync(join(BUILDS, built.jobId, name)));
      check(ok, `${system}: ${name} (${size} bytes) has a valid header`);
    }
  } catch (e) {
    check(false, `${system}: ${(e as Error).message}`);
    console.log(lines.slice(-30).join('\n'));
  }
}

for (const system of CLASSIC) {
  const lines: string[] = [];
  const log = (l: string) => void lines.push(l);
  try {
    const built = await compile({ system, projectDir: join(ROOT, 'templates', system) }, log);
    check(built.ok, `${system}: template builds (${built.size ?? 0} bytes, ${built.stats.map((s) => `${s.region} ${s.used}/${s.size}`).join(', ')})`);
    if (!built.ok) { console.log(lines.join('\n')); continue; }
    const rom = readFileSync(join(BUILDS, built.jobId, built.rom!));
    const d = await decompile(rom, built.rom!, log);
    check(d.header.system === system, `${system}: detected as ${d.header.system}`);
    check(d.roundTrip, `${system}: disassembly rebuilds byte-identical`);
    const again = await compile({ system, projectDir: join(PROJECTS, d.project) }, log);
    check(again.ok, `${system}: disassembled project builds again`);
    if (!d.roundTrip) console.log(lines.slice(-30).join('\n'));
    rmSync(join(PROJECTS, d.project), { recursive: true, force: true });
  } catch (e) {
    check(false, `${system}: ${(e as Error).message}`);
    console.log(lines.slice(-30).join('\n'));
  }
}

for (const [name, data] of [['x.nes', new Uint8Array(4096)], ['x.gba', new Uint8Array(10)]] as const) {
  let message = '';
  try { await decompile(data, name, () => {}); } catch (e) { message = (e as Error).message; }
  check(message.startsWith('Corrupt'), `rejects corrupt ${name}`);
}

process.exit(failed ? 1 : 0);
