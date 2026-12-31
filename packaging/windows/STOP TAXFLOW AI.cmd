@echo off
setlocal
title Stop TAXFLOW AI
cd /d "%~dp0"

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$root = '%~dp0';" ^
  "$procs = Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($root, 'OrdinalIgnoreCase') };" ^
  "if (-not $procs) { 'TAXFLOW AI is not running.' }" ^
  "else { $procs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; 'TAXFLOW AI stopped.' }"

echo.
timeout /t 5 >nul
exit /b 0
