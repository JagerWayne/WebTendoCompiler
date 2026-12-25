# WebTendoCompiler

A portable retro console IDE for Windows. Write, build, take apart, play, cheat on and AI-assist games for
**NES, SNES, Game Boy, Game Boy Color, Game Boy Advance, DS and Nintendo 64**, all driven from the browser.

Every tool, cache and project stays inside this folder. Nothing is installed system-wide: no changes to
`PATH`, the registry or AppData. Delete the folder and it is gone.

[MIT license](LICENSE)

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Setup options](#setup-options)
- [Starting and stopping](#starting-and-stopping)
- [Using the IDE](#using-the-ide)
- [Building games](#building-games)
- [Decompiling and disassembling ROMs](#decompiling-and-disassembling-roms)
- [Opcode Helper](#opcode-helper)
- [Memory, cheats and the cheat library](#memory-cheats-and-the-cheat-library)
- [Phone access over LAN](#phone-access-over-lan)
- [AI agents: romdev and OpenCode](#ai-agents-romdev-and-opencode)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Configuration](#configuration)
- [HTTP API](#http-api)
- [Security model](#security-model)
- [Project layout](#project-layout)
- [Development and testing](#development-and-testing)
- [Updating](#updating)
- [Troubleshooting](#troubleshooting)
- [Limits](#limits)
- [Licenses and legal](#licenses-and-legal)

## Features

| Area | What you get |
|---|---|
| Editor | CodeMirror 6 with assembly and C highlighting, autosave, click-to-jump build errors |
| Build & Play | One click or Ctrl+Enter: save, build, run in the built-in emulator |
| Emulator | Self-hosted EmulatorJS (fceumm, snes9x, gambatte, mGBA), on-screen controls for touch |
| Decompiler | Drop a ROM to get an editable project that rebuilds, with a byte-identical check |
| Pseudocode | On-demand, per-function, for GBA (NES experimental) |
| Opcode Helper | Hover and docked reference for 6502, 65816, SM83 and ARM7TDMI |
| Inspector | ROM header, bank usage, tiles, and the running game's memory |
| Cheats | Memory search, freeze and poke, code converter, import/export, downloadable library |
| Phone access | Optional, PIN protected, with QR code |
| AI agents | Optional romdev MCP tools and OpenCode integration, for all seven consoles |
| Desktop emulators | ares (NES, SNES, GB, GBC, N64) and melonDS (DS), installed inside the folder |

### Console support

| Console | Languages | Build tools | Core |
|---|---|---|---|
| NES | 6502 assembly | cc65 (`ca65`, `ld65`) | fceumm |
| SNES | 65816 assembly | cc65 in 65816 mode | snes9x |
| Game Boy / Color | SM83 assembly, or C with `-GBDK` | RGBDS 1.0.4, or GBDK-2020 4.6.0 | gambatte |
| Game Boy Advance | C and ARM/Thumb assembly | Arm GNU GCC 15.2.1 | mGBA |

### Nintendo 64 and DS

| Console | Language | Build tools | Output | In the browser |
|---|---|---|---|---|
| Nintendo DS | C/C++ | devkitARM + libnds | `.nds` | No: download or local emulator |
| Nintendo 64 | C/C++ | libdragon, MIPS64 GCC | `.z64` | AI (romdev) projects only; libdragon builds: local emulator |

DS and libdragon N64 builds are export-only because the EmulatorJS 4.2.3 cores showed a blank screen for current
libnds and libdragon builds. Disassembly, cheats, memory and tile tools cover only NES, SNES, GB, GBC and GBA.
`.n64` images are not produced. For N64 and DS, **Open in local emulator** (host machine only) uses the bundled ares, or
melonDS for DS. Under **Advanced** you can set the path of another emulator (`.exe`) per console.
romdev N64 games play in the browser only: their renderer shows a black screen in ares. The other five play in the browser. ares also opens NES, SNES, GB and GBC ROMs by hand; it cannot run GBA without
a Game Boy Advance BIOS, which is not included.

These are the Nintendo consoles romdev can build. Virtual Boy, 3DS, GameCube, Wii, Wii U, Switch, Analogue
Pocket and Mega Duck are not supported.

The SDKs live in `toolchain\` (devkitPro inside its own portable MSYS2). Your `PATH` and registry are not touched.

AI-created projects use romdev's own toolchains instead (see [AI agents](#ai-agents-romdev-and-opencode)).

## Requirements

- Windows 10 or 11, 64-bit, with the built-in `curl.exe`, `tar.exe` and PowerShell.
- An internet connection for setup. The app runs offline afterwards.
- A current browser (Edge, Chrome or Firefox).
- Disk space: about 5.5 GB for the full suite; `-Minimal` needs about 500 MB.
- For **Launch OpenCode** only: the [OpenCode](https://opencode.ai) CLI, installed separately.

## Quick start

```powershell
git clone https://github.com/JagerWayne/WebTendoCompiler.git
```

```powershell
cd WebTendoCompiler
```

```powershell
.\setup.bat
```

```powershell
.\start.bat
```

`start.bat` opens <http://localhost:4747>. Pick a console at the top, choose **New project**, then
**Build & Play**.

## Setup options

```powershell
.\setup.bat -All
```

With no flag, setup installs every platform, the desktop emulators, the decompiler and romdev (not the cheat pack). Already installed
tools are skipped, interrupted downloads resume, and the frontend is rebuilt each run. `-Check` only reports
what is installed.

| Flag | Installs |
|---|---|
| `-NES` `-SNES` `-GB` `-GBA` | Tools for that console only (`-GB` covers Game Boy and Color) |
| `-N64` `-NDS` | Tools for that console only |
| `-GBDK` | GBDK-2020: C for GB/GBC |
| `-Emulators` | ares and melonDS (about 85 MB download) |
| `-Minimal` | NES, SNES, GB/GBC and GBA only |
| `-Check` | Report what is installed; change nothing |
| `-Decompiler` | Rizin + rz-ghidra for pseudocode (about 140 MB) |
| `-Cheats` | The libretro cheat pack, five consoles only (about 40 MB download) |
| `-Romdev` | romdev MCP server for AI agents (about 330 MB) |
| `-All` | The full suite plus the cheat pack |
| `-Force` | With `-Cheats` or `-Romdev`: download and install again |
| `-NoFrontend` | Skip rebuilding the web app |

### What gets downloaded

| Part | Version | Checksum verified |
|---|---|---|
| Bun (server, package manager, Vite) | 1.5.0 | yes |
| EmulatorJS and its four cores | 4.2.3 | no |
| cc65 | latest snapshot | no (none published) |
| RGBDS | 1.0.4 | yes |
| mgbdis, embeddable Python, pypng | 3.0, 3.15.3, 0.20220715 | pypng only |
| GBDK-2020 | 4.6.0 | yes |
| Arm GNU GCC (xPack) | 15.2.1 | yes |
| Rizin + rz-ghidra (from the Cutter bundle) | Cutter 2.5.0 | yes |
| romdevtools, with its DS add-on | 0.182.0 | lockfile; add-on SHA-512 |
| ares, melonDS | v148, 1.1 | yes |
| Libretro cheat pack | rolling | no |

## Starting and stopping

| File | Does |
|---|---|
| `start.bat` | Runs the server and opens the browser. `--no-open` skips the browser, `--lan` enables phone access. |
| `start-lan.bat` | Same as `start.bat --lan` |
| `start-hidden.vbs` | Runs with no console window. Put a shortcut in `shell:startup` to start at sign-in. |

Use the header buttons to **Restart** or **Stop** the server. If the frontend or Bun is missing,
`start.bat` runs setup first.

## Using the IDE

- **Console tabs** switch between NES, SNES, GB, GBC, GBA, DS and N64, and open that console's project.
- **Files** lists the current project. Add, import, delete files and projects there.
- **Editor** autosaves. Click an error's `file:line` in the log to jump to it.
- **Emulator** plays the last build or any ROM you drop. The gamepad, restart, full screen and stop
  buttons sit above it.
- **Log / Inspector / Cheats** share the lower right panel.
- **Advanced** adds compiler and linker flags, a side-by-side file view or pseudocode, and tile viewers.
- On narrow screens the panels become a bottom navigation bar.

If a file changes on disk while it is open (an AI agent, another editor), a clean editor reloads it. With
unsaved edits you are asked to **Load the disk version** or **Keep mine**.

## Building games

Each project is a folder under `projects/`, created from a starter in `templates/`. Linker scripts
(`*.cfg`, `*.ld`) are ordinary project files you can edit.

`project.json` holds the project's settings:

| Field | Meaning |
|---|---|
| `system` | `nes`, `snes`, `gb`, `gbc`, `gba`, `n64` or `nds` (required) |
| `toolchain` | `gbdk` for C on GB/GBC, or `romdev` for AI-created projects |
| `sources` | Optional list of source files to build |
| `tiles` | Optional tile viewer format |

### Extra flags

In **Advanced** mode you can add compile and link flags. Quotes work as in a shell, but no shell ever runs.
Only an allowed list is accepted: defines, include folders inside the project, warnings, optimisation and
debug switches, and a checked subset of the `-Wl,`, `-Wa,` and GBDK `-W…` pass-throughs. Response files,
plugin loading and paths outside the project are refused, with the reason shown next to the box.

The last 30 builds are kept in `builds/`.

## Decompiling and disassembling ROMs

Drop a `.nes`, `.sfc`, `.smc`, `.gb`, `.gbc` or `.gba` file anywhere. The app creates a project, rebuilds it
and tells you whether the result matches the original byte for byte.

| Console | Output |
|---|---|
| NES | 6502 source (da65) with header and linker config |
| SNES | Recursive-descent 65816, one file per bank, including large and ExHiROM layouts |
| GB / GBC | RGBDS source from mgbdis |
| GBA | Assemblable ARM/Thumb in chunked files, data files and a linker script |

Code is followed from known entry points. Anything not proven to be code stays as data, so the project
still rebuilds exactly.

**Pseudocode** (Advanced, needs `-Decompiler`): switch from Assembly to Pseudocode, then pick a function.
Results are generated one function at a time and cached. GBA is supported; NES is experimental.

## Opcode Helper

Hover an instruction in a `.s`, `.asm` or `.inc` file for a short card, or click it to fill the panel under
the editor. The panel shows syntax, addressing modes, encoding, length, cycles and affected flags, and can
be searched. Datasets cover 6502, 65816, SM83 and ARM7TDMI, plus assembler directives. Encodings and
lengths are checked against the assemblers; cycle counts and flags are hand-written and not independently
checked.

## Memory, cheats and the cheat library

### Live memory

**Inspector > Memory** shows bank usage, ROM bytes and the running game's WRAM, SRAM, HRAM, VRAM and OAM
(whichever the console has).

### Finding a value

1. Start a game and open the **Cheats** tab.
2. Type the number you see and press **Search**, or **I don't know the number**.
3. Change it in the game, then narrow: *It went up*, *It went down*, *It changed*, *Same as before*, or enter
   the new number.
4. Repeat until few results remain, then add one to the cheat list and switch it on.

**Advanced** adds 8/16/32-bit sizes, signed values, byte order, hex input, region selection, more
comparisons and a raw poke. Each cheat can **Freeze**, **Write Once** or write **Conditionally**. Lists are
saved in the project's `cheats.json`.

### Code formats

| Console | Formats |
|---|---|
| NES, SNES | Game Genie, Pro Action Replay, raw |
| GB, GBC | Game Genie, GameShark, raw |
| GBA | GameShark / Action Replay v1-v2, Action Replay v3, CodeBreaker, raw |

Import and export RetroArch `.cht`, plain text and JSON.

### Cheat library

Install with `setup.bat -Cheats`, or use **Cheat Library** in the Cheats tab. Search by title and region,
preview, then import selected codes or all of them. When a loaded ROM's name matches a file, a suggestion
appears. Imported cheats start switched off.

## Phone access over LAN

```powershell
.\start-lan.bat
```

The console window shows the address and a 6-digit PIN, and the phone button in the header shows a QR code.
If Windows Firewall asks about `bun.exe`, allow private networks only.

Traffic is plain HTTP. A paired phone can build and write projects on your PC, so use this only on a network
you trust. Without `--lan` (or a `HOST` variable) only this PC can connect.

## AI agents: romdev and OpenCode

Install with:

```powershell
.\setup.bat -Romdev
```

The robot button in the header opens the AI panel:

- **Start / Stop / Restart** romdev, with its status and endpoint.
- **Copy** or **Write** an `opencode.jsonc` for the current project.
- **Launch OpenCode** in the project folder (from this PC only).
- **New Game with AI**: pick any of the seven consoles and a game type (platformer, shmup, puzzle, sports, racing,
  adventure, beat em up, fighting, endless runner, rpg, maze or tower defense; the extra types start from the closest starter),
  with a prompt saved as `AI_PROMPT.md`.
- **Update check** for romdev, with one-click update.

Other MCP clients on this PC can use the same endpoint:

```
http://127.0.0.1:4747/api/mcp/romdev?project=<project name>
```

Without `?project=` any of the seven consoles is allowed; with it, only that project's console. The endpoint
rejects other platforms, unknown tools, tools that run arbitrary code, and file paths outside `projects/`.
All paths sent to it must be absolute.

An update installs into a staging folder and keeps the previous copy in `toolchain/romdev.previous`
(about 330 MB).

## Keyboard shortcuts

| Keys | Action |
|---|---|
| Ctrl+Enter | Build & Play |
| Ctrl+S | Save |
| Alt+T | Toggle opcode hover cards |
| Alt+P | Toggle the opcode panel |
| Escape | Close a card or clear the opcode search |
| Arrows, Home, End | Resize panels when a divider has focus |
| Enter | Run or continue a cheat search from its value box |

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `4747` | App server port |
| `HOST` | `127.0.0.1` | Listen address. Anything else turns on LAN mode. |
| `ROMDEV_PORT` | `7331`, or the next free port | Fixes romdev's internal port |
| `WT_DECOMPILE_TIMEOUT` | `30000` | Pseudocode time limit, in milliseconds |
| `WT_CHEATS_DIR` | `cheats/` | Cheat library location |

## HTTP API

The web app uses these. Requests that change anything need the session token (`x-wt-token`) from this PC, or
a PIN session from another device.

| Route | Purpose |
|---|---|
| `GET /api/health` | Status and installed tools |
| `POST /api/server/restart`, `/stop` | Server lifecycle |
| `POST /api/toolchain/install` | Install a console's tools |
| `GET/POST /api/projects`, `/api/projects/<name>`, `/file?path=` | List, create, read, write, delete |
| `POST /api/compile` | Build a project or sent files (streams the log) |
| `POST /api/decompile` | Upload a ROM and create a project |
| `GET /api/decompile/functions`, `POST /api/decompile/function` | Pseudocode |
| `GET /api/cheats/status`, `/search`, `/match`, `/file` | Cheat library |
| `POST /api/cheats/download`, `DELETE /api/cheats` | Download or remove the cheat pack |
| `GET/POST /api/mcp/romdev` | Filtered MCP endpoint |
| `GET /api/romdev/status`, `POST /api/romdev/start`, `/stop`, `/restart` | romdev process |
| `GET /api/opencode/status`, `POST /api/opencode/config`, `/new`, `/launch` | OpenCode |
| `GET /api/updates/check`, `POST /api/updates/romdev` | Versions and updates |

## Security model

- The server listens on `127.0.0.1` unless you turn on LAN mode.
- The `Host` header is checked (blocks DNS rebinding) and foreign `Origin` headers are refused.
- From this PC, changes need the session token in `runtime/session-token`. From other devices, a PIN
  session is required, with rate limiting on wrong guesses.
- The MCP endpoint accepts local agents without the token, but never a request from another website.
- File paths are confined to their folders. Builds run without a shell and with a time limit.
- romdev's own port is bound to this PC and is **not** filtered: the seven-console rule applies only to the
  app's endpoint.

This is a local development tool. Do not expose it to the internet.

## Project layout

```
backend/      server, build and decompile pipelines, self-checks
  romdev/     romdev installer, process manager and MCP filter
frontend/     React + TypeScript + Vite + Tailwind app
shared/       code used by both (cheat codes, flag rules, tiles, QR)
templates/    starter games
docs/         UI research notes
setup.ps1     installer        start*.bat    launchers
```

Created on your PC and not in git: `runtime/`, `toolchain/`, `projects/`, `builds/`, `cheats/`.

## Development and testing

Self-checks live in `backend/check*.ts`. Some need the matching tools installed.

```powershell
.\runtime\bun\bun.exe backend\check.ts
```

| Script | Covers |
|---|---|
| `check` | Builds every template; round-trips NES, SNES, GB, GBC and GBA |
| `check-opcodes`, `check-flags` | Opcode data, flag rules |
| `check-snes`, `check-gba`, `check-pseudocode` | Disassembly and pseudocode |
| `check-lan` | PIN, token and host rules |
| `check-cheats`, `check-scanner`, `check-bridge`, `check-cheatdb` | Codes, search, memory, library |
| `check-romdev-proxy`, `check-updates`, `check-opencode` | AI integration and updates |

Rebuild the frontend from `frontend/`:

```powershell
..\runtime\bun\bun.exe --bun run build
```

## Updating

```powershell
git pull
```

```powershell
.\setup.bat
```

Your projects are not tracked by git, so pulling does not touch them.

## Troubleshooting

| Problem | Try |
|---|---|
| "tools are not installed" | Run `setup.bat` with that console's flag, or press **Install now** |
| Port 4747 is busy | Set `PORT` before running `start.bat` |
| Phone cannot connect | Same Wi-Fi, use `start-lan.bat`, allow `bun.exe` on private networks |
| "Frontend not built" | Run `setup.bat` |
| AI panel says romdev is missing | `setup.bat -Romdev` |
| OpenCode lists no MCP servers | Keep the app running and try again; the first call in a new project can come back empty |
| Cheat search finds nothing | Turn on **Advanced** and include VRAM/OAM |
| Download checksum mismatch | Run setup again; if it persists the publisher changed the file |

## Limits

- Code reached only through jump tables, or copied to RAM, disassembles as data.
- In GBA disassembly, moving code is safe only for references shown as labels.
- The bundled decompiler has no 65816 or SM83 support. GBDK builds show no bank usage.
- Opening Cheats or live memory can briefly rewind the game while memory is located.
- A memory region that cannot be located is searchable but not writable. NES and SNES video memory can be
  poked but not frozen.
- Emulator cores do not report rejected cheat codes. Turning off a NES code may need a game restart.
- Many Game Boy Color codes in the libretro pack are blank or unsupported.
- Not tested: commercial ROMs, a real phone, an AI agent building a complete game, a real romdev version
  upgrade, or a clean-machine install from a fresh clone.

## Licenses and legal

The code in this repository is under the [MIT License](LICENSE).

The tools that setup downloads are **not** covered by it and keep their own licenses, among them EmulatorJS
(GPL-3.0), the emulator cores, cc65, RGBDS, GBDK, Arm GNU GCC, Rizin/Cutter (GPL), romdevtools (MIT, with
GPL and LGPL components), ares (ISC), melonDS (GPL-3.0) and the libretro cheat database. Check them before redistributing a bundled copy.

No games are included. Use ROMs you have the right to use. Nintendo, NES, Super Nintendo and Game Boy are
trademarks of Nintendo; this project is not affiliated with or endorsed by Nintendo.
