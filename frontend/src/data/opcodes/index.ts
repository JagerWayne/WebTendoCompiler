import { PLATFORMS, type SyntaxMode, type System } from '../../../../shared/platforms';
import type { CpuSet } from './types';

// One chunk per CPU family, fetched only when a project for that console is open.
// A CPU family without a dataset gets null and the panel shows no reference.
const LOADERS: Partial<Record<SyntaxMode, () => Promise<{ set: CpuSet }>>> = {
  '6502': () => import('./6502'),
  '65816': () => import('./65816'),
  sm83: () => import('./sm83'),
  arm: () => import('./arm7tdmi'),
  mips: () => import('./mips'),
  v810: () => import('./v810'),
  ppc: () => import('./ppc'),
  aarch64: () => import('./aarch64'),
};

export const loadCpu = async (system: System): Promise<CpuSet | null> => (await LOADERS[PLATFORMS[system].syntaxMode]?.())?.set ?? null;
