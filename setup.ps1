# WebTendoCompiler installer. Downloads portable tools into this folder only:
# no PATH, registry or AppData changes, and nothing is installed system-wide.
# Usage: setup.ps1 [platform flags] [-Minimal] [-Cheats] [-Check] [-Force] [-NoFrontend]
#   Platforms: -NES -SNES -GB -GBDK -GBA -N64 -NDS -VB -3DS -GC -Wii -WiiU -Switch -Pocket -MegaDuck
#   Extras:    -Decompiler -Romdev -Cheats
# No platform or extra flag = the full suite. -Minimal = NES, SNES, GB/GBC and GBA only.
# -Check reports what is installed and changes nothing. -All = full suite plus the cheat database.
# -Force refreshes romdev and the cheat database.
param(
    [switch]$NES, [switch]$SNES, [switch]$GB, [switch]$GBDK, [switch]$GBA, [switch]$N64, [switch]$NDS, [switch]$VB,
    [Alias('3DS')][switch]$N3DS, [switch]$GC, [switch]$Wii, [switch]$WiiU, [switch]$Switch,
    [switch]$Pocket, [switch]$MegaDuck, [switch]$Decompiler, [switch]$Romdev, [switch]$Cheats,
    [switch]$Minimal, [switch]$Check, [switch]$Force, [switch]$All, [switch]$NoFrontend
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Root = $PSScriptRoot
$Cache = Join-Path $Root 'runtime\.downloads'
$Msys = Join-Path $Root 'toolchain\devkitpro\msys64'
$Dkp = 'toolchain\devkitpro\msys64\opt\devkitpro'
$gh = 'https://github.com'

$picked = $NES -or $SNES -or $GB -or $GBDK -or $GBA -or $N64 -or $NDS -or $VB -or $N3DS -or $GC -or $Wii -or $WiiU -or
    $Switch -or $Pocket -or $MegaDuck -or $Decompiler -or $Romdev -or $Cheats
if ($Minimal) { $NES = $SNES = $GB = $GBA = $true }
elseif ($All -or -not $picked) {
    $NES = $SNES = $GB = $GBDK = $GBA = $N64 = $NDS = $VB = $N3DS = $GC = $Wii = $WiiU = $Switch = $Decompiler = $Romdev = $true
}
if ($All) { $Cheats = $true }
if ($Pocket -or $MegaDuck) { $GBDK = $true }

# What "installed" means for each tool; also used by -Check and the disk preflight.
$Markers = [ordered]@{
    'NES'               = 'toolchain\nes\bin\ca65.exe'
    'SNES'              = 'toolchain\snes\bin\ca65.exe'
    'GB/GBC (RGBDS)'    = 'toolchain\gb\rgbds\rgbasm.exe'
    'GBDK-2020'         = 'toolchain\gb\gbdk\bin\lcc.exe'
    'GBA'               = 'toolchain\gba\bin\arm-none-eabi-gcc.exe'
    'N64 (libdragon)'   = 'toolchain\n64\mips64-elf\lib\libdragon.a'
    'Virtual Boy'       = 'toolchain\vb\bin\v810-gcc.exe'
    'DS'                = "$Dkp\libnds\lib\libnds9.a"
    '3DS'               = "$Dkp\libctru\lib\libctru.a"
    '3DS (.cia)'        = 'toolchain\3ds\makerom.exe'
    'GameCube'          = "$Dkp\libogc\lib\cube\libogc.a"
    'Wii'               = "$Dkp\libogc\lib\wii\libogc.a"
    'Wii U'             = "$Dkp\wut\lib\libwut.a"
    'Switch'            = "$Dkp\libnx\lib\libnx.a"
    'Decompiler'        = 'toolchain\decompiler\lib\rizin\plugins\core_ghidra.dll'
    'romdev'            = 'toolchain\romdev\installed.json'
}

if ($Check) {
    foreach ($k in $Markers.Keys) {
        $state = if (Test-Path "$Root\$($Markers[$k])") { 'installed' } else { 'missing' }
        Write-Host ('{0,-18} {1,-10} {2}' -f $k, $state, $Markers[$k])
    }
    return
}

function Test-Tool([string]$Label, [string]$Marker) {
    if (Test-Path "$Root\$Marker") { Write-Host "[skip] $Label already installed"; return $true }
    Write-Host "[install] $Label"
    return $false
}

# Disk preflight for the large SDKs, before anything is downloaded.
$need = 0
if ($N64 -and -not (Test-Path "$Root\$($Markers['N64 (libdragon)'])")) { $need += 3 }
if (($NDS -or $N3DS -or $GC -or $Wii -or $WiiU -or $Switch) -and -not (Test-Path "$Root\$Dkp\tools")) { $need += 4 }
if ($GBA -and -not (Test-Path "$Root\$($Markers['GBA'])")) { $need += 2 }
if ($need) {
    $free = [math]::Floor((Get-Item $Root).PSDrive.Free / 1GB)
    if ($free -lt $need) { throw "Not enough disk space: about $need GB is needed, $free GB is free on $((Get-Item $Root).PSDrive.Name):" }
    Write-Host "Disk space: about $need GB needed, $free GB free."
}

New-Item -ItemType Directory -Force $Cache, "$Root\projects", "$Root\builds" | Out-Null

# Downloads to <name>.part and resumes it after an interruption; renamed only when complete.
function Get-Verified([string]$Url, [string]$Name, [string]$Sha256) {
    $file = Join-Path $Cache $Name
    $part = "$file.part"
    Write-Host "  downloading $Name"
    & curl.exe -fL --retry 3 -sS -C - -o $part $Url
    if ($LASTEXITCODE -ne 0) {
        # The server may not support resuming: start over once.
        if (Test-Path $part) { Remove-Item $part }
        & curl.exe -fL --retry 3 -sS -o $part $Url
        if ($LASTEXITCODE -ne 0) { throw "Download failed: $Url" }
    }
    if ($Sha256) {
        $got = (Get-FileHash $part -Algorithm SHA256).Hash
        if ($got -ne $Sha256) { Remove-Item $part; throw "Checksum mismatch for $Name (got $got)" }
    } else {
        Write-Host "  note: publisher provides no checksum for $Name"
    }
    Move-Item $part $file -Force
    return $file
}

function Expand-Into([string]$Archive, [string]$Dest) {
    New-Item -ItemType Directory -Force $Dest | Out-Null
    & "$env:SystemRoot\System32\tar.exe" -xf $Archive -C $Dest
    if ($LASTEXITCODE -ne 0) { throw "Extract failed: $Archive" }
}

# Extracts to a staging folder, then moves into place, so a failed run never looks installed.
function Install-Zip([string]$Url, [string]$Name, [string]$Sha256, [string]$Dest, [switch]$Strip) {
    $zip = Get-Verified $Url $Name $Sha256
    $stage = "$Cache\stage"
    if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
    Expand-Into $zip $stage
    $src = $stage
    if ($Strip) { $src = (Get-ChildItem $stage -Directory | Select-Object -First 1).FullName }
    if (Test-Path $Dest) { Remove-Item -Recurse -Force $Dest }
    New-Item -ItemType Directory -Force (Split-Path $Dest) | Out-Null
    Move-Item $src $Dest
    Remove-Item $zip
}

# --- Runtime ---

if (-not (Test-Tool 'Bun 1.5.0' 'runtime\bun\bun.exe')) {
    Install-Zip "$gh/oven-sh/bun/releases/download/bun-v1.5.0/bun-windows-x64.zip" 'bun.zip' `
        'a0d14cdac6a3b97cb232fa0786fd371f2634241067e3e6b7f0ed73dcb3054511' "$Root\runtime\bun" -Strip
}

# Checked file by file, so an older install picks up cores added later.
$ejs = "$Root\runtime\emulatorjs"
$files = @('loader.js', 'emulator.min.js', 'emulator.min.css', 'localization/en-US.json',
    'compression/extract7z.js', 'compression/extractzip.js', 'compression/libunrar.js', 'compression/libunrar.wasm', 'version.json')
foreach ($core in 'fceumm', 'snes9x', 'gambatte', 'mgba', 'beetle_vb') {
    $files += "cores/$core-wasm.data", "cores/$core-legacy-wasm.data", "cores/reports/$core.json"
}
$missing = @($files | Where-Object { -not (Test-Path (Join-Path $ejs $_)) })
if ($missing.Count) {
    Write-Host "[install] EmulatorJS 4.2.3 ($($missing.Count) files)"
    foreach ($f in $missing) {
        $out = Join-Path $ejs $f
        New-Item -ItemType Directory -Force (Split-Path $out) | Out-Null
        & curl.exe -fsSL --retry 3 -o "$out.part" "https://cdn.emulatorjs.org/4.2.3/data/$f"
        if ($LASTEXITCODE -ne 0) { throw "Download failed: EmulatorJS $f" }
        Move-Item "$out.part" $out -Force
    }
} else { Write-Host '[skip] EmulatorJS 4.2.3 already installed' }

# --- 8/16-bit and GBA ---

function Install-Cc65([string]$Dest) {
    Install-Zip 'https://sourceforge.net/projects/cc65/files/cc65-snapshot-win32.zip/download' 'cc65.zip' '' $Dest
}

if ($NES -and -not (Test-Tool 'cc65 (NES)' $Markers['NES'])) { Install-Cc65 "$Root\toolchain\nes" }

# SNES uses ca65/da65 in 65816 mode, kept as a separate copy so each console is independent.
if ($SNES -and -not (Test-Tool 'cc65 (SNES, 65816 mode)' $Markers['SNES'])) {
    if (Test-Path "$Root\toolchain\nes\bin\ca65.exe") {
        New-Item -ItemType Directory -Force "$Root\toolchain\snes\bin" | Out-Null
        Copy-Item "$Root\toolchain\nes\bin\ca65.exe", "$Root\toolchain\nes\bin\ld65.exe", "$Root\toolchain\nes\bin\da65.exe" "$Root\toolchain\snes\bin"
    } else {
        Install-Cc65 "$Root\toolchain\snes"
    }
}

if ($GB) {
    if (-not (Test-Tool 'RGBDS 1.0.4 (GB/GBC)' $Markers['GB/GBC (RGBDS)'])) {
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

# Also builds Analogue Pocket and Mega Duck.
if ($GBDK -and -not (Test-Tool 'GBDK-2020 4.6.0 (GB/GBC C, Pocket, Mega Duck)' $Markers['GBDK-2020'])) {
    Install-Zip "$gh/gbdk-2020/gbdk-2020/releases/download/4.6.0/gbdk-win64.zip" 'gbdk.zip' `
        'be247b674b81d990fdf50d1017c86c691833d80f539493b44c6b61af1ad21383' "$Root\toolchain\gb\gbdk" -Strip
}

if ($GBA -and -not (Test-Tool 'Arm GNU GCC 15.2.1 (GBA, ~320 MB)' $Markers['GBA'])) {
    Install-Zip "$gh/xpack-dev-tools/arm-none-eabi-gcc-xpack/releases/download/v15.2.1-1.1/xpack-arm-none-eabi-gcc-15.2.1-1.1-win32-x64.zip" 'armgcc.zip' `
        'bae6a3d1667697ce750c3b13d6d26d80973ecedc2cc87bf04869e83447fd93ea' "$Root\toolchain\gba" -Strip
}

# --- Virtual Boy ---

if ($VB -and -not (Test-Tool 'V810 GCC 4.9.4 (Virtual Boy, ~43 MB)' $Markers['Virtual Boy'])) {
    # VUEngine publishes its Windows build as loose files in a repository; fetch just that folder at a pinned commit.
    $rev = '1a41edcf31c9d3992aea888bf7d4fe71984d25c4'
    $tree = Invoke-RestMethod "https://api.github.com/repos/VUEngine/VUEngine-Studio-Tools/git/trees/${rev}?recursive=1"
    $stage = "$Cache\vb"
    foreach ($item in $tree.tree | Where-Object { $_.type -eq 'blob' -and $_.path -like 'win/gcc/*' }) {
        $out = Join-Path $stage $item.path.Substring('win/gcc/'.Length)
        if (Test-Path $out) { continue }
        New-Item -ItemType Directory -Force (Split-Path $out) | Out-Null
        $url = "https://raw.githubusercontent.com/VUEngine/VUEngine-Studio-Tools/$rev/" + ($item.path -replace ' ', '%20')
        & curl.exe -fsSL --retry 3 -o "$out.part" $url
        if ($LASTEXITCODE -ne 0) { throw "Download failed: $url" }
        Move-Item "$out.part" $out
    }
    if (Test-Path "$Root\toolchain\vb") { Remove-Item -Recurse -Force "$Root\toolchain\vb" }
    New-Item -ItemType Directory -Force "$Root\toolchain" | Out-Null
    Move-Item $stage "$Root\toolchain\vb"
}

# --- MSYS2 + devkitPro (and the host compiler libdragon needs) ---

# Runs a repository script inside the portable MSYS2. Its environment changes are undone afterwards.
function Invoke-Msys([string]$Environment, [string]$Script, [string[]]$ScriptArgs) {
    $old = $env:MSYSTEM, $env:HOME, $env:CHERE_INVOKING
    $env:MSYSTEM = $Environment; $env:HOME = '/home/webtendo'; $env:CHERE_INVOKING = '1'
    try {
        & "$Msys\usr\bin\bash.exe" -l (($Script) -replace '\\', '/') @ScriptArgs
        if ($LASTEXITCODE -ne 0) { throw "$(Split-Path $Script -Leaf) failed (exit $LASTEXITCODE)" }
    } finally { $env:MSYSTEM, $env:HOME, $env:CHERE_INVOKING = $old }
}

$packages = @()
if ($NDS -and -not (Test-Tool 'devkitARM + libnds (DS)' $Markers['DS'])) { $packages += 'nds-dev' }
if ($N3DS -and -not (Test-Tool 'devkitARM + libctru (3DS)' $Markers['3DS'])) { $packages += '3ds-dev' }
if ($GC -and -not (Test-Tool 'devkitPPC + libogc (GameCube)' $Markers['GameCube'])) { $packages += 'gamecube-dev' }
if ($Wii -and -not (Test-Tool 'devkitPPC + libogc (Wii)' $Markers['Wii'])) { $packages += 'wii-dev' }
if ($WiiU -and -not (Test-Tool 'devkitPPC + wut (Wii U)' $Markers['Wii U'])) { $packages += 'wiiu-dev' }
if ($Switch -and -not (Test-Tool 'devkitA64 + libnx (Switch)' $Markers['Switch'])) { $packages += 'switch-dev' }
$buildN64 = $N64 -and -not (Test-Tool 'libdragon (N64)' $Markers['N64 (libdragon)'])
if ($buildN64) { $packages += 'make', 'mingw-w64-ucrt-x86_64-gcc', 'mingw-w64-ucrt-x86_64-make' }

if ($packages.Count) {
    if (-not (Test-Tool 'MSYS2 base 20261216 (~41 MB)' 'toolchain\devkitpro\msys64\usr\bin\bash.exe')) {
        $tar = Get-Verified "$gh/msys2/msys2-installer/releases/download/2026-12-16/msys2-base-x86_64-20261216.tar.xz" `
            'msys2.tar.xz' '4fc0648206189b7a97146dcd52ab305e26f64475910d7933f2e905d3d5c2b702'
        Expand-Into $tar "$Root\toolchain\devkitpro"
        Remove-Item $tar
    }
    # pacman checks every package against the signing keys and resumes partial downloads.
    Invoke-Msys 'MSYS' "$Root\setup\devkitpro.sh" $packages
}

if ($N3DS -and -not (Test-Tool 'makerom 0.19.0 (3DS .cia)' $Markers['3DS (.cia)'])) {
    $zip = Get-Verified "$gh/3DSGuy/Project_CTR/releases/download/makerom-v0.19.0/makerom-v0.19.0-win_x86_64.zip" `
        'makerom.zip' '88df4455e60556374e202d507f54ee03fac7493ec9554ab853157524b6d69db0'
    Expand-Into $zip "$Root\toolchain\3ds"
    Remove-Item $zip
}

# --- N64: prebuilt MIPS GCC, then libdragon built from a pinned trunk commit ---

if ($buildN64) {
    if (-not (Test-Path "$Root\toolchain\n64\bin\mips64-elf-gcc.exe")) {
        # A rolling release: take the current asset's checksum from GitHub.
        $rel = Invoke-RestMethod 'https://api.github.com/repos/DragonMinded/libdragon/releases/tags/toolchain-continuous-prerelease'
        $asset = $rel.assets | Where-Object { $_.name -eq 'gcc-toolchain-mips64-win64.zip' }
        Install-Zip $asset.browser_download_url 'mips.zip' ($asset.digest -replace '^sha256:', '') "$Root\toolchain\n64"
    }
    $commit = 'e356bf3f56f7afbf7e5246329562f145965cfdfc'
    $src = "$Cache\libdragon-src"
    $tar = Get-Verified "$gh/DragonMinded/libdragon/archive/$commit.tar.gz" 'libdragon.tar.gz' ''
    if (Test-Path $src) { Remove-Item -Recurse -Force $src }
    Expand-Into $tar $src
    Invoke-Msys 'UCRT64' "$Root\setup\libdragon.sh" @("$src\libdragon-$commit", "$Root\toolchain\n64")
    Set-Content -Path "$Root\toolchain\n64\libdragon-commit.txt" -Value $commit -Encoding Ascii -NoNewline
    Remove-Item -Recurse -Force $src, $tar
}

# --- Extras ---

# Cutter's zip is the only prebuilt Windows bundle of Rizin with the Ghidra decompiler plugin.
if ($Decompiler -and -not (Test-Tool 'Rizin + rz-ghidra (from Cutter 2.5.0, ~140 MB)' $Markers['Decompiler'])) {
    Install-Zip "$gh/rizinorg/cutter/releases/download/v2.5.0/Cutter-v2.5.0-Windows-x86_64.zip" 'cutter.zip' `
        'a04154a03a392dbf5886a629938582f7d23a93636fa0611c3e1c34905b197e69' "$Root\toolchain\decompiler" -Strip
}

# Libretro cheat database (~40 MB download), only NES, SNES, GB, GBC and GBA, into .\cheats. -Force updates it.
if ($Cheats) {
    Write-Host '[install] cheat database (skipped if present)'
    $env:BUN_INSTALL_CACHE_DIR = "$Root\runtime\.cache\bun"
    $extra = @(); if ($Force) { $extra = @('--force') }
    & "$Root\runtime\bun\bun.exe" "$Root\backend\cheatdb.ts" @extra
    if ($LASTEXITCODE -ne 0) { throw 'cheat database download failed' }
}

# Pinned romdevtools with non-Nintendo consoles removed; install scripts are never run.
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
    $oldTemp = $env:TEMP, $env:TMP
    $env:TEMP = $env:TMP = $Cache
    Push-Location "$Root\frontend"
    try {
        & $bun install --frozen-lockfile
        if ($LASTEXITCODE -ne 0) { throw 'bun install failed' }
        & $bun --bun run build
        if ($LASTEXITCODE -ne 0) { throw 'frontend build failed' }
    } finally { Pop-Location; $env:TEMP, $env:TMP = $oldTemp }
}

Write-Host 'Done. Run start.bat.'
