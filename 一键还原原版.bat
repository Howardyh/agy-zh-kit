@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\restore_original.ps1" -AutoClose %*
if errorlevel 1 (
    echo.
    pause
    exit /b 1
)
