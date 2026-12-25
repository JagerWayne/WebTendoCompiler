// Self-check for the RISC datasets: run with `bun run src/data/opcodes/check.ts` from frontend/.
// Fails if a table row loses a column, a flag string has the wrong width, or an example names another instruction.
import { set as mips } from './mips';
import { set as ppc } from './ppc';
import { set as v810 } from './v810';
import { set as aarch64 } from './aarch64';
import type { CpuSet } from './types';

let failures = 0;
for (const cpu of [mips, v810, ppc, aarch64] as CpuSet[]) {
  for (const [name, op] of cpu.ops) {
    const problems: string[] = [];
    if (op.description.trim() === '' || op.operation.trim() === '') problems.push('missing description or operation');
    if (op.forms.length === 0) problems.push('no forms');
    for (const f of op.forms) {
      if (f.flags.length !== cpu.flagNames.length) problems.push(`flags "${f.flags}" has the wrong width`);
      if (f.bytes !== '4') problems.push(`bytes ${f.bytes}`);
    }
    const example = op.examples[0] ?? '';
    if (op.mnemonic === name && !example.toLowerCase().startsWith(name.split('.')[0].toLowerCase()) && example !== 'none' && example !== '')
      problems.push(`example "${example}" is not this instruction`);
    if (op.gotchas.length !== 1) problems.push('gotcha column missing');
    if (problems.length) {
      failures++;
      console.error(`${cpu.name} ${name}: ${problems.join('; ')}`);
    }
  }
  console.log(`${cpu.name}: ${cpu.ops.size} entries checked`);
}
if (failures) throw new Error(`${failures} opcode table problem(s)`);
