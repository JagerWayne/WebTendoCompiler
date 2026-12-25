// The one list of target platforms. Backend and frontend both derive from it.

/** The original five: the only ones with disassembly, cheats, memory maps and tile tools. */
export type ClassicSystem = 'nes' | 'snes' | 'gb' | 'gbc' | 'gba';
export type System =
  | ClassicSystem
  | 'n64' | 'nds';

export type SyntaxMode = '6502' | '65816' | 'sm83' | 'arm' | 'mips';
export type Group = '8/16-bit' | 'Handhelds' | '3D & Modern';
export type ToolId = 'nes' | 'snes' | 'gb' | 'gbdk' | 'gba' | 'n64' | 'nds';

export type Platform = {
  label: string;
  group: Group;
  cpu: string;
  /** First entry is the main build output, game.<ext>. */
  outputExtensions: string[];
  /** EmulatorJS core, or null for export-only targets. */
  core: string | null;
  recommendedDesktopEmulator: string;
  /** Toolchain the starter template needs. */
  tool: ToolId;
  /** Folders under templates/. */
  starterTemplates: string[];
  syntaxMode: SyntaxMode;
};

const p = (
  label: string, group: Group, cpu: string, outputExtensions: string[], core: string | null,
  recommendedDesktopEmulator: string, tool: ToolId, syntaxMode: SyntaxMode, starterTemplates: string[],
): Platform => ({ label, group, cpu, outputExtensions, core, recommendedDesktopEmulator, tool, syntaxMode, starterTemplates });

// Only consoles romdev can build. N64 and DS have no core: EmulatorJS 4.2.3 showed a blank screen for
// current libdragon and libnds (calico) ROMs, so they open in a desktop emulator.
/** The browser core for a build. romdev's N64 renderer runs on parallel_n64; libdragon ROMs stay blank there, so those builds send no preview. */
export const playCore = (system: System) => PLATFORMS[system].core ?? (system === 'n64' ? 'parallel_n64' : null);

export const PLATFORMS: Record<System, Platform> = {
  nes: p('NES', '8/16-bit', 'Ricoh 2A03 (6502)', ['nes'], 'nes', 'ares', 'nes', '6502', ['nes']),
  snes: p('SNES', '8/16-bit', 'Ricoh 5A22 (65816)', ['sfc'], 'snes', 'ares', 'snes', '65816', ['snes']),
  gb: p('GB', 'Handhelds', 'Sharp SM83', ['gb'], 'gb', 'ares', 'gb', 'sm83', ['gb', 'gb-c']),
  gbc: p('GBC', 'Handhelds', 'Sharp SM83', ['gbc'], 'gb', 'ares', 'gb', 'sm83', ['gbc', 'gbc-c']),
  gba: p('GBA', 'Handhelds', 'ARM7TDMI', ['gba'], 'gba', 'mGBA', 'gba', 'arm', ['gba']),
  nds: p('DS', 'Handhelds', 'ARM946E-S + ARM7TDMI', ['nds'], null, 'melonDS', 'nds', 'arm', ['nds']),
  n64: p('N64', '3D & Modern', 'NEC VR4300 (MIPS)', ['z64'], null, 'ares', 'n64', 'mips', ['n64']),
};

export const SYSTEMS = Object.keys(PLATFORMS) as System[];
export const CLASSIC: ClassicSystem[] = ['nes', 'snes', 'gb', 'gbc', 'gba'];
export const isClassic = (s: string): s is ClassicSystem => (CLASSIC as string[]).includes(s);
export const ROM_EXT = Object.fromEntries(SYSTEMS.map((s) => [s, PLATFORMS[s].outputExtensions[0]])) as Record<System, string>;
