@echo off
setlocal
title Add a TAXFLOW AI shortcut
cd /d "%~dp0"

echo.
echo   This puts a "TAXFLOW AI" icon on your Desktop and in the Start menu.
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$root = '%~dp0';" ^
  "$shell = New-Object -ComObject WScript.Shell;" ^
  "$targets = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'));" ^
  "foreach ($dir in $targets) {" ^
  "  $path = Join-Path $dir 'TAXFLOW AI.lnk';" ^
  "  $lnk = $shell.CreateShortcut($path);" ^
  "  $lnk.TargetPath = Join-Path $root 'TAXFLOW AI.cmd';" ^
  "  $lnk.WorkingDirectory = $root;" ^
  "  $lnk.IconLocation = '%SystemRoot%\System32\shell32.dll,13';" ^
  "  $lnk.Description = 'TAXFLOW AI - tax automation demo';" ^
  "  $lnk.Save();" ^
  "  Write-Host ('  created ' + $path)" ^
  "}"

echo.
echo   Done. Double-click the new icon to start TAXFLOW AI.
echo.
timeout /t 8 >nul
exit /b 0
