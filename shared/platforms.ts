// The one list of target platforms. Backend and frontend both derive from it.

/** The original five: the only ones with disassembly, cheats, memory maps and tile tools. */
export type ClassicSystem = 'nes' | 'snes' | 'gb' | 'gbc' | 'gba';
export type System =
  | ClassicSystem
  | 'pocket' | 'megaduck' | 'n64' | 'nds' | 'vb' | '3ds' | 'gc' | 'wii' | 'wiiu' | 'switch';

export type SyntaxMode = '6502' | '65816' | 'sm83' | 'arm' | 'mips' | 'v810' | 'ppc' | 'aarch64';
export type Group = '8/16-bit' | 'Handhelds' | '3D & Modern';
export type ToolId =
  | 'nes' | 'snes' | 'gb' | 'gbdk' | 'gba' | 'n64' | 'vb'
  | 'nds' | '3ds' | 'gc' | 'wii' | 'wiiu' | 'switch';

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

export const PLATFORMS: Record<System, Platform> = {
  nes: p('NES', '8/16-bit', 'Ricoh 2A03 (6502)', ['nes'], 'nes', 'Mesen', 'nes', '6502', ['nes']),
  snes: p('SNES', '8/16-bit', 'Ricoh 5A22 (65816)', ['sfc'], 'snes', 'bsnes', 'snes', '65816', ['snes']),
  gb: p('GB', 'Handhelds', 'Sharp SM83', ['gb'], 'gb', 'SameBoy', 'gb', 'sm83', ['gb', 'gb-c']),
  gbc: p('GBC', 'Handhelds', 'Sharp SM83', ['gbc'], 'gb', 'SameBoy', 'gb', 'sm83', ['gbc', 'gbc-c']),
  gba: p('GBA', 'Handhelds', 'ARM7TDMI', ['gba'], 'gba', 'mGBA', 'gba', 'arm', ['gba']),
  // No browser core for Pocket or Mega Duck registers: the build also writes a Game Boy preview ROM.
  pocket: p('Analogue Pocket', 'Handhelds', 'SM83 (Game Boy compatible)', ['pocket'], 'gb', 'Analogue Pocket hardware', 'gbdk', 'sm83', ['pocket']),
  megaduck: p('Mega Duck', 'Handhelds', 'SM83', ['bin'], 'gb', 'SameDuck', 'gbdk', 'sm83', ['megaduck']),
  vb: p('Virtual Boy', 'Handhelds', 'NEC V810', ['vb'], 'beetle_vb', 'Mednafen', 'vb', 'v810', ['vb']),
  // Export-only: EmulatorJS 4.2.3's melonDS shows a white screen for current libnds (calico) ROMs,
  // including devkitPro's own hello_world.
  nds: p('DS', 'Handhelds', 'ARM946E-S + ARM7TDMI', ['nds'], null, 'melonDS', 'nds', 'arm', ['nds']),
  '3ds': p('3DS', 'Handhelds', 'ARM11 MPCore', ['3dsx', 'cia'], null, 'Azahar', '3ds', 'arm', ['3ds']),
  // Export-only: libdragon ROMs stayed black on EmulatorJS 4.2.3's parallel_n64 and mupen64plus_next.
  n64: p('N64', '3D & Modern', 'NEC VR4300 (MIPS)', ['z64'], null, 'ares', 'n64', 'mips', ['n64']),
  gc: p('GameCube', '3D & Modern', 'PowerPC Gekko', ['dol'], null, 'Dolphin', 'gc', 'ppc', ['gc']),
  wii: p('Wii', '3D & Modern', 'PowerPC Broadway', ['dol'], null, 'Dolphin', 'wii', 'ppc', ['wii']),
  wiiu: p('Wii U', '3D & Modern', 'PowerPC Espresso', ['rpx', 'wuhb'], null, 'Cemu', 'wiiu', 'ppc', ['wiiu']),
  switch: p('Switch', '3D & Modern', 'ARM Cortex-A57 (AArch64)', ['nro'], null, 'Switch hardware (nxlink)', 'switch', 'aarch64', ['switch']),
};

export const SYSTEMS = Object.keys(PLATFORMS) as System[];
export const CLASSIC: ClassicSystem[] = ['nes', 'snes', 'gb', 'gbc', 'gba'];
export const isClassic = (s: string): s is ClassicSystem => (CLASSIC as string[]).includes(s);
export const ROM_EXT = Object.fromEntries(SYSTEMS.map((s) => [s, PLATFORMS[s].outputExtensions[0]])) as Record<System, string>;
