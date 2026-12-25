@echo off
setlocal
cd /d "%~dp0"
if not exist runtime\bun\bun.exe call setup.bat
if not exist frontend\dist\index.html call setup.bat
set OPEN=--open
set LAN=
for %%A in (%*) do (
    if /i "%%A"=="--no-open" set OPEN=
    if /i "%%A"=="--lan" set LAN=--lan
)
:run
runtime\bun\bun.exe backend\server.ts %OPEN% %LAN%
if errorlevel 76 goto done
if errorlevel 75 (
    set OPEN=
    goto run
)
:done
if errorlevel 1 pause
