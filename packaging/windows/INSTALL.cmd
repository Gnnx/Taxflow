@echo off
rem ---------------------------------------------------------------------------
rem  Installs TAXFLOW AI for the current user (no administrator rights).
rem
rem  Copies the app to %LOCALAPPDATA%\Programs\TAXFLOW AI, creates a Desktop and
rem  a Start-menu shortcut and adds a proper "Apps & features" entry, so the app
rem  starts like any other program and can be removed from Settings.
rem
rem  Your database, uploaded documents, log and generated keys stay in the
rem  "data" folder of the installed app, which this script never overwrites.
rem ---------------------------------------------------------------------------
setlocal EnableExtensions
title Install TAXFLOW AI
cd /d "%~dp0"

set "APPDIR=%LOCALAPPDATA%\Programs\TAXFLOW AI"
set "LAUNCHER=%APPDIR%\TAXFLOW AI.cmd"

if exist "runtime\node.exe" goto :ready
echo.
echo   The app files are not next to this script.
echo   Extract the whole ZIP first ("Extract All"), then run INSTALL.cmd again.
echo   Starting it from inside the ZIP window does not work.
echo.
pause
exit /b 1

:ready
rem Compare the two folders, so re-running the installer inside the installed
rem copy does not copy the folder onto itself.
for %%I in ("%~dp0.") do set "SRC=%%~fI"
for %%I in ("%APPDIR%") do set "DST=%%~fI"

echo.
echo   TAXFLOW AI - install for %USERNAME%
echo   ---------------------------------
echo     from   %SRC%
echo     to     %APPDIR%
echo.

if not exist "%LOCALAPPDATA%\Programs" mkdir "%LOCALAPPDATA%\Programs" 2>nul
if not exist "%APPDIR%" mkdir "%APPDIR%" 2>nul
if /i "%SRC%"=="%DST%" goto :copied

echo   Copying the app (about 340 MB, this takes a minute) ...
robocopy "%SRC%" "%APPDIR%" /E /NFL /NDL /NJH /NJS /NP /XD "%SRC%\data" >nul
if errorlevel 8 goto :copyfailed

:copied
set "VERSION=1.3.1"
for /f "tokens=3" %%v in ('findstr /b /c:"TAXFLOW AI" "%SRC%\VERSION.txt" 2^>nul') do set "VERSION=%%v"

echo   Creating the shortcuts and the Settings entry ...
rem Single quotes only inside PowerShell: nothing in this line can trip cmd.
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$app = $env:APPDIR;" ^
  "$launcher = Join-Path $app 'TAXFLOW AI.cmd';" ^
  "$icon = $env:SystemRoot + '\System32\shell32.dll,13';" ^
  "$shell = New-Object -ComObject WScript.Shell;" ^
  "foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {" ^
  "  $lnk = $shell.CreateShortcut((Join-Path $dir 'TAXFLOW AI.lnk'));" ^
  "  $lnk.TargetPath = $launcher;" ^
  "  $lnk.WorkingDirectory = $app;" ^
  "  $lnk.IconLocation = $icon;" ^
  "  $lnk.Description = 'TAXFLOW AI - bookkeeping and tax';" ^
  "  $lnk.WindowStyle = 7;" ^
  "  $lnk.Save() }" ^
  "$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\TAXFLOW AI';" ^
  "New-Item -Path $key -Force | Out-Null;" ^
  "New-ItemProperty -Path $key -Name DisplayName -Value 'TAXFLOW AI' -PropertyType String -Force | Out-Null;" ^
  "New-ItemProperty -Path $key -Name DisplayVersion -Value $env:VERSION -PropertyType String -Force | Out-Null;" ^
  "New-ItemProperty -Path $key -Name Publisher -Value 'TAXFLOW AI' -PropertyType String -Force | Out-Null;" ^
  "New-ItemProperty -Path $key -Name InstallLocation -Value $app -PropertyType String -Force | Out-Null;" ^
  "New-ItemProperty -Path $key -Name DisplayIcon -Value $icon -PropertyType String -Force | Out-Null;" ^
  "New-ItemProperty -Path $key -Name UninstallString -Value ([char]34 + (Join-Path $app 'UNINSTALL.cmd') + [char]34) -PropertyType String -Force | Out-Null;" ^
  "New-ItemProperty -Path $key -Name NoModify -Value 1 -PropertyType DWord -Force | Out-Null;" ^
  "New-ItemProperty -Path $key -Name NoRepair -Value 1 -PropertyType DWord -Force | Out-Null"
if errorlevel 1 echo   (the shortcut or the Settings entry could not be created - the app still runs from %APPDIR%)

echo.
echo   Installed.
echo.
echo     Start it:   press the Windows key, type  TAXFLOW AI, press Enter
echo                 (or double-click the new Desktop icon)
echo     Your data:  %APPDIR%\data
echo     Remove it:  Settings - Apps - Installed apps - TAXFLOW AI
echo                 (or run "%APPDIR%\UNINSTALL.cmd")
echo.
choice /c YN /n /m "  Start TAXFLOW AI now? [Y/N] "
if errorlevel 2 goto :done
start "" "%LAUNCHER%"

:done
echo.
timeout /t 5 >nul
exit /b 0

:copyfailed
echo.
echo   Copying the files failed (robocopy exit code %ERRORLEVEL%).
echo   Nothing was installed. You can still run the app from this folder:
echo   double-click TAXFLOW AI.cmd.
echo.
pause
exit /b 1
