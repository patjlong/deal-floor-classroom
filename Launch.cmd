@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 22.12 or newer from https://nodejs.org/en/download
  echo Then close this window and double-click Launch.cmd again.
  pause
  exit /b 1
)
node tools\launch.mjs
if errorlevel 1 pause
