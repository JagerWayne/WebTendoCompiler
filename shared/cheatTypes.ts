// Contract shared by the cheat codes, memory bridge, scanner and UI.
import type { ClassicSystem } from './platforms';
export type CheatSystem = ClassicSystem;
export type RegionId = 'wram' | 'iwram' | 'sram' | 'hram' | 'vram' | 'oam';
export type Width = 8 | 16 | 32;

/** gba has two GameShark/Action Replay generations with different encryption, so the choice is explicit. */
export type CheatFormat = 'gg' | 'par' | 'gameshark' | 'gameshark-v1' | 'par-v3' | 'codebreaker' | 'raw';

export type Decoded = {
  /** Bus address as the console sees it. */
  address: number;
  value: number;
  width: Width;
  compare?: number;
  /** True when the code patches ROM, so only the emulator's own cheat engine can apply it. */
  rom: boolean;
};

export type CheatEntry = {
  id: string;
  label: string;
  enabled: boolean;
  /** 'raw' is applied by writing RAM; 'code' is handed to the core. Never both. */
  kind: 'raw' | 'code';
  address: number;
  /** Set for scan results: banked memory makes an address alone ambiguous. */
  region?: RegionId;
  offset?: number;
  width: Width;
  value: number;
  mode: 'freeze' | 'once' | 'conditional';
  code?: string;
  format?: CheatFormat;
  compare?: number;
};
