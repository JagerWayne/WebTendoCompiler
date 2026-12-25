import type { System } from '../../api';
import type { CpuSet } from './types';

// One chunk per CPU, fetched only when a project for that console is open.
const LOADERS: Record<System, () => Promise<{ set: CpuSet }>> = {
  nes: () => import('./6502'),
  snes: () => import('./65816'),
  gb: () => import('./sm83'),
  gbc: () => import('./sm83'),
  gba: () => import('./arm7tdmi'),
};

export const loadCpu = async (system: System): Promise<CpuSet> => (await LOADERS[system]()).set;
