// GCC-based targets. The flags mirror each SDK's own build rules, but every tool is run
// directly from an argv array: no make, no shell, and only allowlisted user flags.
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEVKITPRO, ROOT } from './common';
import type { System } from '../shared/platforms';

export type NativeSystem = 'n64' | 'nds';

export type Build = {
  dir: string;
  sources: string[];
  asFlags: string[];
  ldFlags: string[];
  step: (argv: string[], env: Record<string, string>) => Promise<boolean>;
};

const fwd = (p: string) => p.replaceAll('\\', '/');
const DKP = fwd(DEVKITPRO);
const N64 = fwd(join(ROOT, 'toolchain', 'n64'));
const dkTool = (n: string) => `${DKP}/tools/bin/${n}.exe`;
const dkEnv = {
  DEVKITPRO: DKP,
  DEVKITARM: `${DKP}/devkitARM`,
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
  }
}

export const isNative = (system: System): system is NativeSystem =>
  ['n64', 'nds'].includes(system);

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
    if (!(await tool([`${t.prefix}${isCpp ? 'g++' : 'gcc'}.exe`, ...t.cflags, ...(std ? [std] : []),'-O2', '-Wall', '-I.', ...b.asFlags, '-c', src, '-o', obj])))
      return null;
    objects.push(obj);
  }
  // libdragon always links with g++.
  const linker = `${t.prefix}${cpp || system === 'n64' ? 'g++' : 'gcc'}.exe`;
  if (!(await tool([linker, '-o', 'game.elf', ...objects, ...t.link(b), ...b.ldFlags]))) return null;
  return t.pack(b, tool);
}
