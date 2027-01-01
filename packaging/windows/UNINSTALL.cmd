@echo off
rem ---------------------------------------------------------------------------
rem  Removes TAXFLOW AI from this PC: the Desktop and Start-menu shortcuts, the
rem  "Apps & features" entry and the program folder. It asks before touching the
rem  data folder, which holds the database and the uploaded documents.
rem
rem  The installed copy runs this from %LOCALAPPDATA%\Programs\TAXFLOW AI; the
rem  portable copy runs it from wherever you extracted the ZIP.
rem ---------------------------------------------------------------------------
setlocal EnableExtensions
title Uninstall TAXFLOW AI

set "HERE=%~dp0"
if "%HERE:~-1%"=="\" set "HERE=%HERE:~0,-1%"

rem Working from %TEMP% keeps this folder free, so it can be deleted at the end.
cd /d "%TEMP%"

echo.
echo   Uninstall TAXFLOW AI
echo   --------------------
echo     program folder:  %HERE%
if exist "%HERE%\data" echo     your data:       %HERE%\data
echo.
choice /c YN /n /m "  Remove TAXFLOW AI (shortcuts, Settings entry, program folder)? [Y/N] "
if errorlevel 2 goto :cancelled

echo.
echo   Removing the shortcuts ...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$shell = New-Object -ComObject WScript.Shell;" ^
  "foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {" ^
  "  $lnk = Join-Path $dir 'TAXFLOW AI.lnk';" ^
  "  if (Test-Path $lnk) {" ^
  "    if ($shell.CreateShortcut($lnk).TargetPath -like '*TAXFLOW*') { Remove-Item -Force $lnk } } }"

echo   Removing the Settings entry ...
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\TAXFLOW AI" /f >nul 2>&1

if not exist "%HERE%\data" goto :deleteapp
echo.
choice /c YN /n /m "  Delete your data too (database, uploaded documents)? [Y/N] "
if errorlevel 2 goto :keepdata
goto :deleteapp

:keepdata
echo.
echo   Kept: %HERE%\data
echo   The program files stay in that folder so nothing is lost; delete the
echo   folder yourself once you no longer need the data.
echo.
timeout /t 8 >nul
exit /b 0

:deleteapp
echo.
echo   Deleting the program folder ...
rem A small helper deletes the folder after this window has let go of it.
set "REMOVER=%TEMP%\taxflow-remove.cmd"
> "%REMOVER%" echo @echo off
>> "%REMOVER%" echo ping -n 3 127.0.0.1 ^>nul
>> "%REMOVER%" echo rmdir /s /q "%HERE%"
>> "%REMOVER%" echo del /q "%%~f0" ^>nul 2^>^&1
start "" /min "%REMOVER%"

echo.
echo   TAXFLOW AI was removed from this PC.
echo.
timeout /t 6 >nul
exit /b 0

:cancelled
echo.
echo   Nothing was removed.
echo.
timeout /t 6 >nul
exit /b 0
