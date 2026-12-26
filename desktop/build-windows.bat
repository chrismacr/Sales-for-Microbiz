@echo off
setlocal
echo Building Sales for Microbiz (Rust + Tauri v2)...
cd /d "%~dp0\.."

where cargo >nul 2>nul
if errorlevel 1 (
  echo Rust toolchain ^(cargo^) not found. Install Rust from https://rustup.rs and try again.
  pause
  exit /b 1
)

if not "%~1"=="" (
  node desktop\set-version.mjs "%~1"
  if errorlevel 1 exit /b 1
)

call npm install --legacy-peer-deps
if errorlevel 1 exit /b 1

call npm run build
if errorlevel 1 exit /b 1

echo Generating native Windows app icons...
call npx --yes @tauri-apps/cli@2 icon public\pwa-512x512.png
if errorlevel 1 exit /b 1

echo Compiling native Rust Windows installer (.exe)...
call npx --yes @tauri-apps/cli@2 build --bundles nsis
if errorlevel 1 exit /b 1

echo.
echo Done! Native Windows installer created inside src-tauri\target\release\bundle\nsis\
pause
