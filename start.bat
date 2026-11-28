@echo off
title Trail follower bot
cd /d "%~dp0"

echo.
echo  === Mineflayer End Chunk Trail Follower ===
echo.

rem ---- 1. Node.js ----
where node >nul 2>nul
if not errorlevel 1 goto have_node
echo Node.js is not installed yet. Trying to install it for you...
where winget >nul 2>nul
if errorlevel 1 goto no_winget
winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
echo.
echo If Node.js was installed: CLOSE this window and double-click start.bat again.
pause
exit /b

:no_winget
echo Could not install it automatically. Your browser will open the Node.js website:
echo download the LTS version, install it (click Next on every step), then double-click start.bat again.
start "" https://nodejs.org/
pause
exit /b

:have_node
rem ---- 2. The bot's parts (first time only) ----
if exist "node_modules\mineflayer" goto have_modules
echo Installing the bot's parts. This takes a minute the first time...
call npm install --no-audit --no-fund
if not errorlevel 1 goto have_modules
echo.
echo Installing failed. Check your internet connection and double-click start.bat again.
pause
exit /b

:have_modules
rem ---- 3. Setup questions (first time only) ----
if exist "config.json" goto start_bot
node setup.js
if errorlevel 1 goto failed

:start_bot
rem ---- 4. Start ----
echo Starting the bot. Live map: http://localhost:3000   Type quit and press Enter to stop.
echo.
node index.js
echo.
echo The bot stopped.
pause
exit /b

:failed
pause
