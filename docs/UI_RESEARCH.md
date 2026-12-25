# UI research and component specs

**How this was done, and its limits.** A few web searches (Compiler Explorer, EmulatorJS, the W3C
window-splitter pattern, libretro/RetroPie touch overlays) plus prior knowledge of the reference apps.
The reference apps were **not** exercised hands-on, and the searches found nothing specific on
StackBlitz layout or click-to-source in Compiler Explorer. Treat per-app observations as informed
recollection, not measurement.

Sources: [W3C APG window splitter](https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter),
[Compiler Explorer](https://github.com/compiler-explorer/compiler-explorer),
[EmulatorJS options](https://emulatorjs.org/docs/options),
[libretro overlays](https://docs.libretro.com/development/retroarch/input/overlay),
[RetroPie virtual gamepad](https://retropie.org.uk/docs/Virtual-Gamepad).

Shared rules: 8px spacing scale, one accent colour, 2px focus ring on every control, transitions
120-180 ms on colour/opacity/transform only, all motion off under `prefers-reduced-motion`.

| Component | References | Patterns adopted (the spec) | Trade-off / gap found |
|---|---|---|---|
| App shell / header | VS Code Web, StackBlitz | One top bar; Build & Play is the only filled button; three columns on desktop, bottom tabs on mobile | Unsaved edits are saved automatically before a build |
| Console switcher + toolchain status | RetroArch core list, StackBlitz template picker | Segmented control; dot *and* text for installed/missing; missing tool shows the exact command and an Install button | Status must not rely on colour alone |
| File explorer | VS Code, CodeSandbox | Project picker above a flat file list; binary files open in the inspector; add/upload/delete inline | Empty state offers a starter for the current console |
| Editor | VS Code, Compiler Explorer | CodeMirror 6, Ctrl+S, Ctrl+Enter to build; Advanced adds a second read-only pane for comparison | CodeMirror virtualises lines, so large disassemblies are fine |
| Build/decompile console | Compiler Explorer, WebAssembly Studio | Live streamed log, `file:line` is a button that jumps the editor, status pill, `aria-live` | Beginners need hints: plain-English note under known error shapes |
| Emulator + touch controls | EmulatorJS, RetroArch overlays, RetroPie | Own controls **below** the canvas, never over it; large targets; D-pad left, face buttons right, Start/Select centre; X/Y only on SNES, L/R on SNES and GBA | Audio needs a user gesture: play is always started by a click |
| Inspector (header / tiles / hex / memory) | Mesen debugger, HexEd.it | Tabbed; header as definition list; tile canvas with format selector; hex paged 4 KB; bank usage as labelled bars | Disassembled projects record their tile format |
| Beginner / Advanced toggle | StackBlitz, Compiler Explorer | Persisted switch; Beginner hides flags, compare pane, hex and tiles | Never hides errors or the file list |
| Server control bar | Portainer, Jupyter | Connection pill; restart and stop ask for confirmation; restart auto-reconnects; stopped state says how to start again | A browser cannot start a stopped server: say so |

No structural choice conflicted with the specified layout, so building continued without pausing.

## Opcode Helper

Compiler Explorer was checked live; VS Code and the online 6502/Z80 tools are from prior knowledge, not re-checked.

| Component | References | Patterns adopted (the spec) | Gap found |
|---|---|---|---|
| Inline tooltip | Compiler Explorer (compact card, "more" elsewhere), VS Code hover | 350 ms hover delay; short card: name, one line, matched syntax, bytes/cycles, flags; "View full details" sends it to the panel; Escape closes | Hover does not exist on touch: tap updates the panel instead |
| Docked panel | VS Code Problems panel, 6502 online references | Under the editor, drag to resize, collapse to its header; follows the cursor; Pin holds an entry; search browses everything; current addressing mode highlighted | Reference pages do not follow the line you are on |
| Tooltip toggle | VS Code settings, editor toolbars | Same pressed-state button in the editor toolbar and panel header, saved locally, Alt+T | Turning tooltips off must not turn off the panel |

Keys: Alt+T tooltips, Alt+P panel, Escape closes the tooltip. No structural choice conflicted with the specified layout.

## Added panels (LAN, pseudocode, live memory, cheats, cheat library)

These follow the patterns above (tabs in the right column, a bottom-nav entry on mobile, existing theme
classes). No new reference-app research was done for them. Cheat search follows the RetroArch and Cheat
Engine flow named in the request.

## 15-console expansion (console switcher, emulator viewport, artifact card, launcher, opcode helper)

**Research done, and its limits.** This pass made no new web searches. It read the vendored EmulatorJS 4.2.3 source
(`runtime/emulatorjs/emulator.min.js`) for control schemes, core names and analog input ids, and the existing
components for patterns. Treat the layouts below as specs from that source and the repo, not as tested on a device.

| Component | References | Patterns adopted (the spec) | Gap found |
|---|---|---|---|
| Console switcher | Existing header segmented control, RetroArch core list | One summary button showing the current console; a grouped list (8/16-bit, Handhelds, 3D & Modern) in a native `details`, so Escape closes it and no script is needed. Each row shows **text** "Installed" or "Missing" with a dot, and a missing toolchain shows `setup.bat -FLAG` | Fifteen buttons do not fit the header |
| Toolchain status badges | Existing "tools not installed" alert | Same text-and-dot rule as above; the alert uses the same `setup.bat` flag table (`SETUP_FLAG` in `api.ts`) | Status never relies on colour alone |
| Emulator viewport and touch pad | EmulatorJS control schemes (`n64`, `nds`, `vb`, `gb`), RetroPie overlays | Controls stay **below** the picture. N64: stick (drag or arrow keys), Z, L/R, C cluster, A/B, Start. VB: two d-pads and a Red/Grey toggle (a CSS filter, not a core option). NDS: standard pad plus X/Y and L/R, taller picture, touch goes to the core's own canvas | Touch on the NDS screens is not tested. The VB toggle is a visual filter only |
| Artifact export card | Compiler Explorer download list | Shown in place of the player for targets with no browser core: one link per artifact, size, full sha256, the recommended desktop emulator, and "Open in local emulator" only when the launcher allows it | Mega Duck gets a Game Boy preview, labelled as such |
| Local launcher path | Advanced-mode settings | Hidden unless the server says the client is on the host (`allowed`), and only under Advanced | Depends on the launcher backend, which another agent implements |
| Opcode helper (N64, Virtual Boy, Wii/GC/Wii U, Switch) | Existing Compiler Explorer-style panel | Same panel, lazy chunk per CPU family. MIPS III, V810, PowerPC and AArch64 tables list what each instruction does; encodings and cycles are shown as `-` | V810 bit-string instructions are not listed |

Classic-only features (disassembly, tiles, memory, cheats, cheat library, pseudocode, AI agent, ROM import) show a
single "not available for <console> yet" message rather than empty data. No choice here conflicted with the layout in this file.
