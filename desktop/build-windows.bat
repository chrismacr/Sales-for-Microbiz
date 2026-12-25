@echo off
setlocal
echo Building Sales for Microbiz web bundle...
cd /d "%~dp0\.."
if not "%~1"=="" (
  node desktop\set-version.mjs "%~1"
  if errorlevel 1 exit /b 1
)
call npm install --legacy-peer-deps
if errorlevel 1 exit /b 1
call npm run build
if errorlevel 1 exit /b 1

echo Installing desktop packager dependencies...
cd /d "%~dp0"
call npm install --legacy-peer-deps
if errorlevel 1 exit /b 1

echo Building Windows installer (.exe)...
call npm run dist:win
if errorlevel 1 exit /b 1

echo.
echo Done! Installer created inside desktop\release\
pause
