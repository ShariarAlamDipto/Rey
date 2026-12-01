@echo off
rem Double-click to start Rey. The first run installs dependencies (needs Node.js 20+).
cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=
if not exist "node_modules\electron\dist\electron.exe" (
  echo First run: installing dependencies, this takes a minute...
  call npm install || goto :fail
  call npx install-electron --no || goto :fail
)
start "" "node_modules\electron\dist\electron.exe" .
exit /b 0
:fail
echo.
echo Setup failed. Make sure Node.js 20+ is installed, then run this file again.
pause
