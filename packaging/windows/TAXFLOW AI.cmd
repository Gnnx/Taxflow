@echo off
setlocal
title TAXFLOW AI
chcp 65001 >nul 2>&1
cd /d "%~dp0"

if exist "runtime\node.exe" goto :haveRuntime
echo.
echo   TAXFLOW AI cannot start: the runtime folder is missing.
echo.
echo   Extract the whole ZIP again, keeping every folder
echo   (runtime, apps, node_modules and launch.mjs live next to this file).
echo.
pause
exit /b 1

:haveRuntime
if exist "launch.mjs" goto :haveApp
echo.
echo   TAXFLOW AI cannot start: launch.mjs is missing.
echo   Extract the ZIP again.
echo.
pause
exit /b 1

:haveApp
"runtime\node.exe" "launch.mjs" %*

echo.
echo   TAXFLOW AI has stopped. This window closes in 10 seconds.
timeout /t 10 >nul
exit /b 0
