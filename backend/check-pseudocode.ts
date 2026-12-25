// Self-check for on-demand pseudocode. Usage: runtime\bun\bun.exe backend\check-pseudocode.ts
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUILDS, installed, PROJECTS, ROOT, type System } from './common';
import { compile } from './compile';
import { decompileFunction, listFunctions } from './pseudocode';

let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failed++;
};
const throws = async (fn: () => unknown) => {
  try { await fn(); return false; } catch { return true; }
};

const made: string[] = [];
async function project(system: System) {
  const built = await compile({ system, projectDir: join(ROOT, 'templates', system) }, () => {});
  const name = `zz-pseudo-check-${system}-${Date.now().toString(36)}`;
  const dir = join(PROJECTS, name);
  mkdirSync(dir, { recursive: true });
  made.push(dir);
  writeFileSync(join(dir, 'project.json'), JSON.stringify({ system }));
  writeFileSync(join(dir, `original.${system}`), readFileSync(join(BUILDS, built.jobId, built.rom!)));
  return { name, dir };
}

try {
  const gba = await project('gba');
  const list = listFunctions(gba.name, 1, '');
  check(list.total > 0 && list.functions.length <= 50, `gba: ${list.total} functions listed`);
  check(listFunctions(gba.name, 1, 'no-such-name').total === 0, 'search filters');
  check(listFunctions(gba.name, 999, '').page === list.pages, 'page is clamped');

  for (const bad of ['0x08000000; !calc', '`id`', '-1', 1.5, 0x02000000])
    check(await throws(() => decompileFunction(gba.name, bad, 'thumb')), `rejects address ${bad}`);
  check(await throws(() => decompileFunction(gba.name, 0x08000000, 'x86; !calc')), 'rejects arch');
  check(await throws(() => decompileFunction('../x', 0x08000000, 'arm')), 'rejects project path');

  if (installed().decompiler) {
    const fn = list.functions.find((f) => f.arch === 'thumb') ?? list.functions[0];
    const first = await decompileFunction(gba.name, fn.address, fn.arch);
    check(first.status === 'ok' && first.code.includes('{'), `gba: decompiles ${fn.name} (${first.status})`);
    const again = await decompileFunction(gba.name, `0x${fn.address.toString(16)}`, fn.arch);
    check(again.status === 'ok' && again.cached && first.status === 'ok' && again.code === first.code, 'second request is cached');
    if (first.status === 'ok') console.log(first.code.split('\n').slice(0, 12).join('\n'));

    const nes = await project('nes');
    const nesList = listFunctions(nes.name, 1, '');
    const target = nesList.functions[0];
    const out = await decompileFunction(nes.name, target.address, '6502');
    check(out.status === 'ok' && out.experimental, `nes (experimental): ${target.name} of ${nesList.total} (${out.status})`);
    if (out.status === 'ok') console.log(out.code.split('\n').slice(0, 12).join('\n'));
  } else {
    const r = await decompileFunction(gba.name, 0x08000000, 'arm');
    check(r.status === 'missing', 'missing decompiler reported');
  }

  const gb = await project('gb');
  check(await throws(() => listFunctions(gb.name, 1, '')), 'gb: unsupported processor is refused');
} finally {
  for (const dir of made) if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}

process.exit(failed ? 1 : 0);
