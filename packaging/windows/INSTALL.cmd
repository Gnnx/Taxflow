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
rem Compare the two folders so re-running the installer inside the installed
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

echo   Copying the app (about 340 MB, this takes a moment) ...
robocopy "%SRC%" "%APPDIR%" /E /NFL /NDL /NJH /NJS /NP /XD "%SRC%\data" >nul
if errorlevel 8 goto :copyfailed

:copied
echo   Creating the shortcuts ...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$shell = New-Object -ComObject WScript.Shell;" ^
  "foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {" ^
  "  $lnk = $shell.CreateShortcut((Join-Path $dir 'TAXFLOW AI.lnk'));" ^
  "  $lnk.TargetPath = '%LAUNCHER%';" ^
  "  $lnk.WorkingDirectory = '%APPDIR%';" ^
  "  $lnk.IconLocation = '%SystemRoot%\System32\shell32.dll,13';" ^
  "  $lnk.Description = 'TAXFLOW AI - bookkeeping and tax';" ^
  "  $lnk.WindowStyle = 7;" ^
  "  $lnk.Save() }"

set "VERSION=1.3.1"
for /f "tokens=3" %%v in ('findstr /b /c:"TAXFLOW AI" "%SRC%\VERSION.txt" 2^>nul') do set "VERSION=%%v"

echo   Registering the app for removal in Settings ...
set "KEY=HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\TAXFLOW AI"
reg add "%KEY%" /v DisplayName /t REG_SZ /d "TAXFLOW AI" /f >nul
reg add "%KEY%" /v DisplayVersion /t REG_SZ /d "%VERSION%" /f >nul
reg add "%KEY%" /v Publisher /t REG_SZ /d "TAXFLOW AI" /f >nul
reg add "%KEY%" /v InstallLocation /t REG_SZ /d "%APPDIR%" /f >nul
reg add "%KEY%" /v DisplayIcon /t REG_SZ /d "%SystemRoot%\System32\shell32.dll,13" /f >nul
reg add "%KEY%" /v UninstallString /t REG_SZ /d "\"%APPDIR%\UNINSTALL.cmd\"" /f >nul
reg add "%KEY%" /v NoModify /t REG_DWORD /d 1 /f >nul
reg add "%KEY%" /v NoRepair /t REG_DWORD /d 1 /f >nul

echo.
echo   Installed.
echo.
echo     Start it:   press the Windows key, type  TAXFLOW AI, press Enter
echo                 (or double-click the new Desktop icon)
echo     Your data:  %APPDIR%\data
echo     Remove it:  Settings - Apps - Installed apps - TAXFLOW AI
echo                 (or run %APPDIR%\UNINSTALL.cmd)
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
