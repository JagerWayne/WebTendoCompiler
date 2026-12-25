// Self-check: build every starter template, disassemble each ROM and rebuild it byte for byte.
// Usage: runtime\bun\bun.exe backend\check.ts
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { BUILDS, PROJECTS, ROOT, safeJoin, SYSTEMS } from './common';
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

for (const system of SYSTEMS) {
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
