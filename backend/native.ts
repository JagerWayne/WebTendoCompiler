// GCC-based targets. The flags mirror each SDK's own build rules, but every tool is run
// directly from an argv array: no make, no shell, and only allowlisted user flags.
import { copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEVKITPRO, ROOT } from './common';
import type { System } from '../shared/platforms';

export type NativeSystem = 'n64' | 'nds' | 'vb' | '3ds' | 'gc' | 'wii' | 'wiiu' | 'switch';

export type Build = {
  dir: string;
  sources: string[];
  /** Linker script, for targets that take one from the project. */
  script?: string;
  asFlags: string[];
  ldFlags: string[];
  step: (argv: string[], env: Record<string, string>) => Promise<boolean>;
};

const fwd = (p: string) => p.replaceAll('\\', '/');
const DKP = fwd(DEVKITPRO);
const N64 = fwd(join(ROOT, 'toolchain', 'n64'));
const VB = fwd(join(ROOT, 'toolchain', 'vb'));
const MAKEROM = join(ROOT, 'toolchain', '3ds', 'makerom.exe');
const dkTool = (n: string) => `${DKP}/tools/bin/${n}.exe`;
const dkEnv = {
  DEVKITPRO: DKP,
  DEVKITARM: `${DKP}/devkitARM`,
  DEVKITPPC: `${DKP}/devkitPPC`,
  DEVKITA64: `${DKP}/devkitA64`,
  WUT_ROOT: `${DKP}/wut`,
};

type Target = {
  /** Path prefix of gcc/g++/objcopy/strip. */
  prefix: string;
  env: Record<string, string>;
  cflags: string[];
  /** Added after the objects when linking. */
  link: (b: Build) => string[];
  /** Turns game.elf into the artifacts and returns their names, or null on failure. */
  pack: (b: Build, tool: (argv: string[]) => Promise<boolean>) => Promise<string[] | null>;
};

const elf2dol: Target['pack'] = async (_, tool) =>
  (await tool([dkTool('elf2dol'), 'game.elf', 'game.dol'])) ? ['game.dol'] : null;

const ogc = (mode: '-mogc' | '-mrvl', lib: 'cube' | 'wii', libs: string[]): Target => {
  const machine = ['-DGEKKO', mode, '-mcpu=750', '-meabi', '-mhard-float'];
  return {
    prefix: `${DKP}/devkitPPC/bin/powerpc-eabi-`,
    env: dkEnv,
    cflags: [...machine, `-I${DKP}/libogc/include`],
    link: () => [...machine, `-L${DKP}/libogc/lib/${lib}`, ...libs],
    pack: elf2dol,
  };
};

function targetFor(system: NativeSystem): Target {
  switch (system) {
    case 'n64': {
      const machine = ['-march=vr4300', '-mtune=vr4300', '-mabi=o64'];
      return {
        prefix: `${N64}/bin/mips64-elf-`,
        env: { N64_INST: N64 },
        cflags: [...machine, `-I${N64}/mips64-elf/include`, '-falign-functions=32', '-ffunction-sections', '-fdata-sections', '-g', '-DN64'],
        link: () => ['-lc', '-mabi=o64', '-Wl,-g', `-Wl,-L${N64}/mips64-elf/lib`, '-Wl,-ldragon', '-Wl,-lm', '-Wl,-ldragonsys', '-Wl,-Tn64.ld', '-Wl,--gc-sections', '-Wl,--wrap', '-Wl,__do_global_ctors'],
        pack: async (b, tool) => {
          const bin = (n: string) => `${N64}/bin/${n}.exe`;
          if (!(await tool([bin('n64sym'), 'game.elf', 'game.elf.sym']))) return null;
          copyFileSync(join(b.dir, 'game.elf'), join(b.dir, 'game.elf.stripped'));
          const ok =
            (await tool([bin('mips64-elf-strip'), '-s', 'game.elf.stripped'])) &&
            (await tool([bin('n64elfcompress'), '-o', './', '-c', '1', 'game.elf.stripped'])) &&
            (await tool([bin('n64tool'), '--title', 'WEBTENDO', '--toc', '--output', 'game.z64', '--align', '256', 'game.elf.stripped', '--align', '8', 'game.elf.sym', '--align', '8']));
          return ok ? ['game.z64'] : null;
        },
      };
    }
    case 'nds': {
      const machine = ['-march=armv5te', '-mtune=arm946e-s', '-mthumb'];
      return {
        prefix: `${DKP}/devkitARM/bin/arm-none-eabi-`,
        env: dkEnv,
        cflags: [...machine, '-g', '-ffunction-sections', '-fdata-sections', '-DARM9', '-D__NDS__', `-I${DKP}/libnds/include`, `-I${DKP}/calico/include`],
        link: () => [`-specs=${DKP}/calico/share/ds9.specs`, ...machine, `-L${DKP}/libnds/lib`, `-L${DKP}/calico/lib`, '-lnds9', '-lcalico_ds9'],
        pack: async (_, tool) =>
          (await tool([dkTool('ndstool'), '-c', 'game.nds', '-9', 'game.elf', '-7', `${DKP}/calico/bin/ds7_maine.elf`, '-b', `${DKP}/calico/share/nds-icon.bmp`, 'WebTendo;Homebrew;WebTendoCompiler']))
            ? ['game.nds']
            : null,
      };
    }
    case '3ds': {
      const machine = ['-march=armv6k', '-mtune=mpcore', '-mfloat-abi=hard', '-mtp=soft'];
      return {
        prefix: `${DKP}/devkitARM/bin/arm-none-eabi-`,
        env: dkEnv,
        cflags: [...machine, '-g', '-mword-relocations', '-ffunction-sections', '-D__3DS__', `-I${DKP}/libctru/include`],
        link: () => ['-specs=3dsx.specs', ...machine, `-L${DKP}/libctru/lib`, '-lctru', '-lm'],
        pack: async (b, tool) => {
          const ok =
            (await tool([dkTool('smdhtool'), '--create', 'WebTendo', 'Homebrew', 'WebTendoCompiler', `${DKP}/libctru/default_icon.png`, 'game.smdh'])) &&
            (await tool([dkTool('3dsxtool'), 'game.elf', 'game.3dsx', '--smdh=game.smdh']));
          if (!ok) return null;
          // A .cia needs an exheader description; projects without app.rsf only get the .3dsx.
          if (!existsSync(join(b.dir, 'app.rsf'))) return ['game.3dsx'];
          return (await tool([MAKEROM, '-f', 'cia', '-o', 'game.cia', '-elf', 'game.elf', '-rsf', 'app.rsf', '-icon', 'game.smdh', '-exefslogo', '-target', 't']))
            ? ['game.3dsx', 'game.cia']
            : null;
        },
      };
    }
    case 'gc':
      return ogc('-mogc', 'cube', ['-logc', '-lm']);
    case 'wii':
      return ogc('-mrvl', 'wii', ['-lwiiuse', '-lbte', '-logc', '-lm']);
    case 'wiiu': {
      const machine = ['-DESPRESSO', '-mcpu=750', '-meabi', '-mhard-float'];
      return {
        prefix: `${DKP}/devkitPPC/bin/powerpc-eabi-`,
        env: dkEnv,
        cflags: [...machine, '-ffunction-sections', '-D__WIIU__', '-D__WUT__', `-I${DKP}/wut/include`],
        link: () => [...machine, `-specs=${DKP}/wut/share/wut.specs`, `-L${DKP}/wut/lib`, '-lwut'],
        pack: async (_, tool) =>
          (await tool([dkTool('elf2rpl'), 'game.elf', 'game.rpx'])) &&
          (await tool([dkTool('wuhbtool'), 'game.rpx', 'game.wuhb', '--name=WebTendo', '--author=WebTendoCompiler']))
            ? ['game.rpx', 'game.wuhb']
            : null,
      };
    }
    case 'switch': {
      const machine = ['-march=armv8-a+crc+crypto', '-mtune=cortex-a57', '-mtp=soft', '-fPIE'];
      return {
        prefix: `${DKP}/devkitA64/bin/aarch64-none-elf-`,
        env: dkEnv,
        cflags: [...machine, '-g', '-ffunction-sections', '-D__SWITCH__', `-I${DKP}/libnx/include`],
        link: () => [`-specs=${DKP}/libnx/switch.specs`, ...machine, `-L${DKP}/libnx/lib`, '-lnx'],
        pack: async (_, tool) =>
          (await tool([dkTool('nacptool'), '--create', 'WebTendo', 'WebTendoCompiler', '1.0.0', 'game.nacp'])) &&
          (await tool([dkTool('elf2nro'), 'game.elf', 'game.nro', '--nacp=game.nacp']))
            ? ['game.nro']
            : null,
      };
    }
    case 'vb':
      return {
        prefix: `${VB}/bin/v810-`,
        env: {},
        cflags: ['-ffreestanding'],
        link: (b) => ['-nostartfiles', '-T', b.script!],
        pack: async (_, tool) =>
          (await tool([`${VB}/bin/v810-objcopy.exe`, '-O', 'binary', '--gap-fill', '0xFF', '--pad-to', '0x07020000', 'game.elf', 'game.vb']))
            ? ['game.vb']
            : null,
      };
  }
}

export const isNative = (system: System): system is NativeSystem =>
  ['n64', 'nds', 'vb', '3ds', 'gc', 'wii', 'wiiu', 'switch'].includes(system);

/** Compiles, links and packs. Returns the artifact names (main output first), or null on failure. */
export async function buildNative(system: NativeSystem, b: Build): Promise<string[] | null> {
  const t = targetFor(system);
  const tool = (argv: string[]) => b.step(argv, t.env);
  const cpp = b.sources.some((s) => /\.(cpp|cc|cxx)$/i.test(s));
  const objects: string[] = [];
  for (const src of b.sources) {
    const isCpp = /\.(cpp|cc|cxx)$/i.test(src);
    const std = isCpp ? '-std=gnu++17' : /\.c$/i.test(src) ? '-std=gnu11' : null;
    const obj = `${src}.o`;
    // PowerPC as only reads "r3" with -mregnames; limited to assembly so C symbols named r3 stay symbols.
    const regnames = /\.s$/i.test(src) && t.prefix.includes('powerpc') ? ['-Wa,-mregnames'] : [];
    if (!(await tool([`${t.prefix}${isCpp ? 'g++' : 'gcc'}.exe`, ...t.cflags, ...regnames, ...(std ? [std] : []),'-O2', '-Wall', '-I.', ...b.asFlags, '-c', src, '-o', obj])))
      return null;
    objects.push(obj);
  }
  // libdragon always links with g++.
  const linker = `${t.prefix}${cpp || system === 'n64' ? 'g++' : 'gcc'}.exe`;
  if (!(await tool([linker, '-o', 'game.elf', ...objects, ...t.link(b), ...b.ldFlags]))) return null;
  return t.pack(b, tool);
}
