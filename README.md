# WebTendoCompiler

A portable retro console IDE for Windows: write, build, take apart and play NES, SNES, Game Boy,
Game Boy Color and Game Boy Advance games in the browser. Everything stays inside this folder:
no system PATH, registry or AppData changes.

## Start

```powershell
.\setup.bat
```

```powershell
.\start.bat
```

`start.bat` opens http://localhost:4747 (set `PORT` to change it). `start-hidden.vbs` runs it with no
console window; to start at sign-in, put a shortcut to it in `shell:startup`.

`setup.bat` flags: `-NES -SNES -GB -GBA -Decompiler -GBDK -Cheats -Romdev -All`. With no console flag it installs
all five consoles. Already installed tools are skipped.

| Optional flag | Adds |
|---|---|
| `-Decompiler` | Pseudocode (GBA; NES experimental) |
| `-GBDK` | C for Game Boy and Game Boy Color (GBDK-2020) |
| `-Romdev` | romdev (MCP tools for AI agents) in `toolchain/romdev/`, cut down to the five consoles |
| `-Cheats` | The libretro cheat pack in `cheats/` (about 39 MB download). Add `-Force` to refresh it. |

## Phone access (LAN)

```powershell
.\start-lan.bat
```

The console window shows the address and a 6-digit PIN; the phone button in the app header shows a QR
code. If Windows Firewall asks about `bun.exe`, allow private networks only. Traffic is plain HTTP, and
a paired phone can build and write projects on this PC, so use a network you trust. `--lan` or a
`HOST` environment variable do the same; without them only this PC can connect.

## What gets installed

| Part | Version | Checksum verified |
|---|---|---|
| Bun (server, package manager, Vite) | 1.5.0 | yes |
| EmulatorJS (fceumm, snes9x, gambatte, mGBA cores) | 4.2.3 | no |
| cc65 (NES; SNES in 65816 mode) | latest snapshot | no (none published) |
| RGBDS, mgbdis, embeddable Python, pypng | 1.0.4, 3.0, 3.15.3, 0.20220715 | RGBDS and pypng |
| Arm GNU GCC (xPack), for GBA | 15.2.1 | yes |
| Rizin + rz-ghidra, from the Cutter bundle (optional, about 140 MB) | Cutter 2.5.0 | yes |
| GBDK-2020 (optional) | 4.6.0 | yes |
| romdevtools (optional) | 0.182.0 | lockfile |
| Libretro cheat pack (optional) | rolling | no |

## Using it

- **Build & Play** (Ctrl+Enter) saves, builds and starts the emulator. Click an error's `file:line` to jump to it.
- Drop a ROM anywhere to disassemble it into a new project. The app rebuilds it and tells you whether
  the result is byte-identical.
- **Advanced** adds compiler and linker flags, a side-by-side file view or on-demand pseudocode, and
  tile viewers. Linker scripts (`*.cfg`, `*.ld`) are ordinary files in the project. Flags are split like a
  shell would (quotes work) but no shell runs; only an allowed list is accepted.
- **Inspector > Memory** shows bank usage, ROM bytes and the running game's RAM.
- **Cheats**: search the game's memory (search, change the value in game, search again), freeze or poke
  what you find, convert Game Genie, PAR, GameShark and CodeBreaker codes, and import or export `.cht`,
  text and JSON. Lists are saved in the project's `cheats.json`.
- **Cheat Library** (in the Cheats tab) searches the downloaded pack; a suggestion appears when a loaded
  ROM's name matches a file.
- **Opcode Helper**: hover an instruction for a short card, or click it to fill the panel under the editor.
  Alt+T toggles the hover cards, Alt+P the panel, Escape closes a card. It covers `.s`, `.asm` and `.inc` files.

## AI agents (OpenCode)

The robot button in the header starts romdev, writes `opencode.jsonc` into the current project, launches
OpenCode, or creates a new game from a romdev starter. Agents connect to
`http://127.0.0.1:4747/api/mcp/romdev`, which only passes through NES, SNES, GB, GBC and GBA calls on files
inside `projects/`. If port 7331 is taken it uses the next free one; `ROMDEV_PORT` fixes it to a port. The panel also checks for romdev updates; an update
keeps the previous copy in `toolchain/romdev.previous` (about 330 MB).

## Limits

- The five-console filter applies to the app's endpoint. romdev's own port is unfiltered to programs on this PC.
- The filter checks platforms and file extensions, not ROM contents. It was not checked whether compiled
  source can `#include` files from elsewhere on the PC.

- Disassembly follows code from known entry points. Code reached only through jump tables, or copied to
  RAM, stays as data: it rebuilds exactly but cannot be edited as instructions.
- In GBA disassembly, moving code is safe only for references shown as labels.
- Pseudocode covers GBA, and NES experimentally. The bundled decompiler has no 65816 or SM83 support.
  Projects imported before this version must be imported again to use it.
- GBDK builds show no bank usage.
- Live memory is located inside each core; a region that cannot be proven is searchable but cannot be
  written. Opening Cheats or Live memory can briefly rewind the game while it locates blank memory.
  NES and SNES video memory can be poked but not frozen by address.
- Cores do not report rejected cheat codes. Disabling a NES code may not take effect until the game restarts.
- In the cheat pack, many Game Boy Color entries are blank, banked GameShark codes the core ignores, or
  Xploder codes, which are not supported.
- Live memory, cheats, disassembly and the cheat library were tested with the starter games and made-up ROMs,
  not commercial games.
- Opcode Helper encodings and lengths are checked against the assemblers; cycle counts and flags are
  hand-written and not checked against a second source.

## Layout and development

`backend/` server and pipelines, `frontend/` React app, `shared/` code used by both,
`templates/` starter games, `cheats/` the downloaded cheat pack, `projects/` your work, `builds/` the last 30 builds.
UI research notes: [docs/UI_RESEARCH.md](docs/UI_RESEARCH.md).

Self-checks (`check.ts` builds and round-trips all five consoles; the others are `check-opcodes`,
`check-flags`, `check-snes`, `check-gba`, `check-pseudocode`, `check-lan`, `check-cheats`, `check-scanner`,
`check-bridge`, `check-cheatdb`, `check-romdev-proxy`, `check-updates` and `check-opencode`):

```powershell
.\runtime\bun\bun.exe backend\check.ts
```

Frontend rebuild, from `frontend/`:

```powershell
..\runtime\bun\bun.exe --bun run build
```

EmulatorJS is GPL-3.0; the other tools keep their own licences.
