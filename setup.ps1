# WebTendoCompiler installer. Downloads portable tools into this folder only.
# Usage: setup.ps1 [-NES] [-SNES] [-GB] [-GBDK] [-GBA] [-Decompiler] [-Cheats] [-Romdev] [-Force] [-All]
# No console flag = all consoles, without the decompiler or GBDK (C for GB/GBC).
# -Romdev installs the romdev MCP server (AI agents) into toolchain\romdev. -Force refreshes it and -Cheats.
param([switch]$NES, [switch]$SNES, [switch]$GB, [switch]$GBDK, [switch]$GBA, [switch]$Decompiler, [switch]$Cheats, [switch]$Romdev, [switch]$Force, [switch]$All, [switch]$NoFrontend)

$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot
$Cache = Join-Path $Root 'runtime\.downloads'
if ($All) { $NES = $SNES = $GB = $GBDK = $GBA = $Decompiler = $Cheats = $Romdev = $true }
if (-not ($NES -or $SNES -or $GB -or $GBDK -or $GBA -or $Decompiler -or $Cheats -or $Romdev)) { $NES = $SNES = $GB = $GBA = $true }

New-Item -ItemType Directory -Force $Cache, "$Root\projects", "$Root\builds" | Out-Null

function Get-Verified([string]$Url, [string]$Name, [string]$Sha256) {
    $file = Join-Path $Cache $Name
    Write-Host "  downloading $Name"
    & curl.exe -fL --retry 3 -sS -o $file $Url
    if ($LASTEXITCODE -ne 0) { throw "Download failed: $Url" }
    if ($Sha256) {
        $got = (Get-FileHash $file -Algorithm SHA256).Hash
        if ($got -ne $Sha256) { Remove-Item $file; throw "Checksum mismatch for $Name (got $got)" }
    } else {
        Write-Host "  note: publisher provides no checksum for $Name"
    }
    return $file
}

# Extracts to a staging folder, then moves into place, so a failed run never looks installed.
function Install-Zip([string]$Url, [string]$Name, [string]$Sha256, [string]$Dest, [switch]$Strip) {
    $zip = Get-Verified $Url $Name $Sha256
    $stage = "$Cache\stage"
    if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
    New-Item -ItemType Directory -Force $stage | Out-Null
    & "$env:SystemRoot\System32\tar.exe" -xf $zip -C $stage
    if ($LASTEXITCODE -ne 0) { throw "Extract failed: $Name" }
    $src = $stage
    if ($Strip) { $src = (Get-ChildItem $stage -Directory | Select-Object -First 1).FullName }
    if (Test-Path $Dest) { Remove-Item -Recurse -Force $Dest }
    New-Item -ItemType Directory -Force (Split-Path $Dest) | Out-Null
    Move-Item $src $Dest
    Remove-Item $zip
}

function Test-Tool([string]$Label, [string]$Marker) {
    if (Test-Path "$Root\$Marker") { Write-Host "[skip] $Label already installed"; return $true }
    Write-Host "[install] $Label"
    return $false
}

$gh = 'https://github.com'

if (-not (Test-Tool 'Bun 1.5.0' 'runtime\bun\bun.exe')) {
    Install-Zip "$gh/oven-sh/bun/releases/download/bun-v1.5.0/bun-windows-x64.zip" 'bun.zip' `
        'a0d14cdac6a3b97cb232fa0786fd371f2634241067e3e6b7f0ed73dcb3054511' "$Root\runtime\bun" -Strip
}

if (-not (Test-Tool 'EmulatorJS 4.2.3' 'runtime\emulatorjs\version.json')) {
    $stage = "$Cache\ejs"
    $files = @('loader.js', 'emulator.min.js', 'emulator.min.css', 'localization/en-US.json',
        'compression/extract7z.js', 'compression/extractzip.js', 'compression/libunrar.js', 'compression/libunrar.wasm')
    foreach ($core in 'fceumm', 'snes9x', 'gambatte', 'mgba') {
        $files += "cores/$core-wasm.data", "cores/$core-legacy-wasm.data", "cores/reports/$core.json"
    }
    $files += 'version.json'
    foreach ($f in $files) {
        $out = Join-Path $stage $f
        New-Item -ItemType Directory -Force (Split-Path $out) | Out-Null
        & curl.exe -fsSL --retry 3 -o $out "https://cdn.emulatorjs.org/4.2.3/data/$f"
        if ($LASTEXITCODE -ne 0) { throw "Download failed: EmulatorJS $f" }
    }
    Move-Item $stage "$Root\runtime\emulatorjs"
}

function Install-Cc65([string]$Dest) {
    Install-Zip 'https://sourceforge.net/projects/cc65/files/cc65-snapshot-win32.zip/download' 'cc65.zip' '' $Dest
}

if ($NES -and -not (Test-Tool 'cc65 (NES)' 'toolchain\nes\bin\ca65.exe')) { Install-Cc65 "$Root\toolchain\nes" }

# SNES uses ca65/da65 in 65816 mode, kept as a separate copy so each console is independent.
if ($SNES -and -not (Test-Tool 'cc65 (SNES, 65816 mode)' 'toolchain\snes\bin\ca65.exe')) {
    if (Test-Path "$Root\toolchain\nes\bin\ca65.exe") {
        New-Item -ItemType Directory -Force "$Root\toolchain\snes\bin" | Out-Null
        Copy-Item "$Root\toolchain\nes\bin\ca65.exe", "$Root\toolchain\nes\bin\ld65.exe", "$Root\toolchain\nes\bin\da65.exe" "$Root\toolchain\snes\bin"
    } else {
        Install-Cc65 "$Root\toolchain\snes"
    }
}

if ($GB) {
    if (-not (Test-Tool 'RGBDS 1.0.4 (GB/GBC)' 'toolchain\gb\rgbds\rgbasm.exe')) {
        Install-Zip "$gh/gbdev/rgbds/releases/download/v1.0.4/rgbds-win64.zip" 'rgbds.zip' `
            'bd1d7e386f290afd57f4ea9a7353bfcd4ae10884a94c5c1f2fc42a75db7f97e6' "$Root\toolchain\gb\rgbds"
    }
    if (-not (Test-Tool 'Python 3.15.3 embeddable' 'runtime\python\python.exe')) {
        Install-Zip 'https://www.python.org/ftp/python/3.15.3/python-3.15.3-embed-amd64.zip' 'python.zip' '' "$Root\runtime\python"
    }
    if (-not (Test-Tool 'mgbdis 3.0' 'toolchain\gb\mgbdis\mgbdis.py')) {
        Install-Zip "$gh/mattcurrie/mgbdis/archive/refs/tags/v3.0.zip" 'mgbdis.zip' '' "$Root\toolchain\gb\mgbdis" -Strip
    }
    if (-not (Test-Tool 'pypng (mgbdis dependency)' 'runtime\python\png.py')) {
        $whl = Get-Verified 'https://files.pythonhosted.org/packages/3e/b9/3766cc361d93edb2ce81e2e1f87dd98f314d7d513877a342d31b30741680/pypng-0.20220715.0-py3-none-any.whl' `
            'pypng.zip' '4a43e969b8f5aaafb2a415536c1a8ec7e341cd6a3f957fd5b5f32a4cfeed902c'
        & "$env:SystemRoot\System32\tar.exe" -xf $whl -C "$Root\runtime\python" png.py
        Remove-Item $whl
    }
    # The embeddable Python ignores the script's own folder, so list mgbdis in its path file.
    $pth = (Get-ChildItem "$Root\runtime\python\python*._pth").FullName
    if (-not (Select-String -Path $pth -SimpleMatch 'mgbdis' -Quiet)) {
        Add-Content -Path $pth -Value '..\..\toolchain\gb\mgbdis' -Encoding Ascii
    }
}

if ($GBDK -and -not (Test-Tool 'GBDK-2020 4.6.0 (C for GB/GBC)' 'toolchain\gb\gbdk\bin\lcc.exe')) {
    Install-Zip "$gh/gbdk-2020/gbdk-2020/releases/download/4.6.0/gbdk-win64.zip" 'gbdk.zip' `
        'be247b674b81d990fdf50d1017c86c691833d80f539493b44c6b61af1ad21383' "$Root\toolchain\gb\gbdk" -Strip
}

if ($GBA -and -not (Test-Tool 'Arm GNU GCC 15.2.1 (GBA, ~320 MB)' 'toolchain\gba\bin\arm-none-eabi-gcc.exe')) {
    Install-Zip "$gh/xpack-dev-tools/arm-none-eabi-gcc-xpack/releases/download/v15.2.1-1.1/xpack-arm-none-eabi-gcc-15.2.1-1.1-win32-x64.zip" 'armgcc.zip' `
        'bae6a3d1667697ce750c3b13d6d26d80973ecedc2cc87bf04869e83447fd93ea' "$Root\toolchain\gba" -Strip
}

# Cutter's zip is the only prebuilt Windows bundle of Rizin with the Ghidra decompiler plugin.
if ($Decompiler -and -not (Test-Tool 'Rizin + rz-ghidra (from Cutter 2.5.0, ~140 MB)' 'toolchain\decompiler\lib\rizin\plugins\core_ghidra.dll')) {
    Install-Zip "$gh/rizinorg/cutter/releases/download/v2.5.0/Cutter-v2.5.0-Windows-x86_64.zip" 'cutter.zip' `
        'a04154a03a392dbf5886a629938582f7d23a93636fa0611c3e1c34905b197e69' "$Root\toolchain\decompiler" -Strip
}

# Libretro cheat database (~40 MB download), only the five consoles, into .\cheats. -Force updates it.
if ($Cheats) {
    Write-Host '[install] cheat database (skipped if present)'
    $env:BUN_INSTALL_CACHE_DIR = "$Root\runtime\.cache\bun"
    $extra = @(); if ($Force) { $extra = @('--force') }
    & "$Root\runtime\bun\bun.exe" "$Root\backend\cheatdb.ts" @extra
    if ($LASTEXITCODE -ne 0) { throw 'cheat database download failed' }
}

# Pinned romdevtools with other consoles removed; install scripts are never run.
if ($Romdev) {
    Write-Host '[install] romdev (AI agent tools, ~330 MB)'
    $extra = @(); if ($Force) { $extra = @('--force') }
    & "$Root\runtime\bun\bun.exe" "$Root\backend\romdev\install.ts" @extra
    if ($LASTEXITCODE -ne 0) { throw 'romdev install failed' }
}

if (-not $NoFrontend) {
    Write-Host '[build] frontend'
    $bun = "$Root\runtime\bun\bun.exe"
    $env:BUN_INSTALL_CACHE_DIR = "$Root\runtime\.cache\bun"
    $env:TEMP = $env:TMP = $Cache
    Push-Location "$Root\frontend"
    try {
        & $bun install --frozen-lockfile
        if ($LASTEXITCODE -ne 0) { throw 'bun install failed' }
        & $bun --bun run build
        if ($LASTEXITCODE -ne 0) { throw 'frontend build failed' }
    } finally { Pop-Location }
}

Write-Host 'Done. Run start.bat.'
