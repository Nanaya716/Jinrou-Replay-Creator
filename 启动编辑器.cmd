@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "人狼 Replay Studio.exe" (
  pwsh -NoProfile -ExecutionPolicy Bypass -File "desktop\build.ps1"
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
start "" "人狼 Replay Studio.exe"
