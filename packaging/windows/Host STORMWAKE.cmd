@echo off
rem Hosts an online race. It serves the game to this PC (localhost:4173), runs the bundled host server for friends
rem on TCP port 24565, and opens the game with the host key. Only the host needs Node.js. Nothing is built,
rem installed or downloaded here. Extra options are passed to the server, for example --code.
rem No ( ) blocks: a folder name such as "STORMWAKE (1)" would break them.
setlocal
title STORMWAKE host - keep this window open
set "HERE=%~dp0"
rem The host server opens the game on this port, so leave it as it is.
set "GAMEPORT=4173"

where node >nul 2>nul
if errorlevel 1 goto no_node
rem "call" so that a node.cmd from a version manager cannot end this script.
call node -e "process.exit(Number(process.versions.node.split('.')[0]) < 22 ? 1 : 0)"
if errorlevel 1 goto old_node
if not exist "%HERE%server\stormwake-server.mjs" goto missing_files
if not exist "%HERE%game\build.txt" goto missing_files

powershell -NoProfile -ExecutionPolicy Bypass -File "%HERE%serve.ps1" -Port %GAMEPORT% -Check
if errorlevel 2 goto other_copy
if not errorlevel 1 goto run_server

start "STORMWAKE game window - keep open" /min powershell -NoProfile -ExecutionPolicy Bypass -File "%HERE%serve.ps1" -Port %GAMEPORT% -NoBrowser
powershell -NoProfile -ExecutionPolicy Bypass -File "%HERE%serve.ps1" -Port %GAMEPORT% -Check -WaitSeconds 30
if errorlevel 1 goto no_game

:run_server
node "%HERE%server\stormwake-server.mjs" --open %*
echo.
echo The host server has stopped.
echo When you have finished playing, close the minimised STORMWAKE game window too.
goto finish

:no_node
echo.
echo Hosting needs Node.js version 22 or newer, and this PC does not have it.
echo Only the host needs it. Get the LTS version from https://nodejs.org
echo then run this file again.
echo To play on your own, or to join a friend, use "Play STORMWAKE.cmd" instead.
goto finish

:old_node
echo.
echo Hosting needs Node.js version 22 or newer. This PC has an older one:
call node --version
echo Get the LTS version from https://nodejs.org then run this file again.
goto finish

:missing_files
echo.
echo Some files are missing. Unzip the whole zip into a folder first, and do not
echo run this from inside the zip.
goto finish

:other_copy
echo.
echo Port %GAMEPORT% is already in use, probably by a different copy of STORMWAKE.
echo Close the other STORMWAKE black window, then run this file again.
goto finish

:no_game
echo.
echo The game window did not start, so the host server was not started.
echo Close any other STORMWAKE windows and run this file again. If it still fails,
echo run "Play STORMWAKE.cmd" to see the error it prints.
goto finish

:finish
echo.
pause
