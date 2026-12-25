// Builder for the fixed-width RISC tables (MIPS, PowerPC, AArch64). Every instruction is 4 bytes here.
// Encodings and cycle counts are left out on purpose: the table says what each instruction does.
import { flagString, rows, type CpuSet, type Form, type Op } from './types';

/** Columns: mnemonic | full name | category | flags | description | operation | example | operands | gotcha. Use no "|" inside a cell. */
export function buildRisc(table: string, flagNames: string[], name: string, common: string[], aliases: Record<string, string> = {}): CpuSet {
  const ops = new Map<string, Op>();
  for (const [mnemonic, fullName, category, flags, description, operation, example, operands, gotcha] of rows(table)) {
    const form: Form = { syntax: example, mode: operands, hex: '-', bytes: '4', cycles: '-', flags: flagString(flagNames, flags) };
    ops.set(mnemonic, { mnemonic, fullName, category, description, operation, examples: [example], gotchas: [gotcha], forms: [form] });
  }
  for (const [alias, target] of Object.entries(aliases)) ops.set(alias, ops.get(target)!);
  return { name, flagNames, ops, common };
}
