/** '0' cleared, '1' set, '*' affected by the result, '-' unchanged, '?' depends on the operand or mode. */
export type Flag = '0' | '1' | '*' | '-' | '?';

export type Form = {
  syntax: string;
  mode: string;
  hex: string;
  bytes: string;
  cycles: string;
  /** One character per entry of CpuSet.flagNames. */
  flags: string;
  /** ARM only. */
  state?: 'arm' | 'thumb';
  /** A concrete instruction for this form, used by the self-check. */
  sample?: string;
};

export type Op = {
  mnemonic: string;
  fullName: string;
  category: string;
  description: string;
  operation: string;
  examples: string[];
  gotchas: string[];
  forms: Form[];
};

export type CpuSet = {
  name: string;
  flagNames: string[];
  /** Keyed by lower-case mnemonic, including aliases and suffixed spellings. */
  ops: Map<string, Op>;
  /** Quick-pick mnemonics for the empty state. */
  common: string[];
};

/** Turns "N Z C0 I1" into a flag string following `names`. "all" marks every flag affected. */
export function flagString(names: string[], spec: string): string {
  if (spec === 'all') return '*'.repeat(names.length);
  const set = new Map(spec.split(' ').filter(Boolean).map((t) => [t[0], (t[1] ?? '*') as Flag]));
  return names.map((n) => set.get(n) ?? '-').join('');
}

export const hex2 = (v: number) => v.toString(16).toUpperCase().padStart(2, '0');

/** Splits a table of `|`-separated rows, one per line. */
export const rows = (table: string) => table.trim().split('\n').map((l) => l.split('|').map((c) => c.trim()));
