@echo off
rem Starts TAXFLOW AI on Windows with the Node.js already installed on this PC.
rem Nothing is compiled or installed: the app is ready in this folder.
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed on this PC.
  echo Install Node 20 or newer from https://nodejs.org and run this file again.
  echo.
  echo The Windows app download needs no Node at all - see README-FIRST.txt in the
  echo taxflow-ai-<version>-windows-x64.zip if you would rather have that.
  pause
  exit /b 1
)

if not exist ".env" (
  echo Writing .env with fresh secrets ^(keep this file, do not share it^)
  node -e "const c=require('node:crypto');console.log('JWT_ACCESS_SECRET='+c.randomBytes(32).toString('hex'));console.log('JWT_REFRESH_SECRET='+c.randomBytes(32).toString('hex'))" > .env
  echo NODE_ENV=production>> .env
  echo AI_ENABLED=false>> .env
)

for /f "usebackq eol=# tokens=1,* delims==" %%A in (".env") do set "%%A=%%B"
if "%PORT%"=="" set "PORT=3000"

echo.
echo TAXFLOW AI starting on http://localhost:%PORT%
echo Sign in with admin@taxflow.example / Taxflow!2026
echo Close this window to stop the app.
echo.
node server.mjs

echo.
echo The app has stopped.
pause
