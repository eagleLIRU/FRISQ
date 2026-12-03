@echo off
setlocal
cd /d "%~dp0"
title FRISQ - install
where node >nul 2>nul || (echo Node.js is required. & goto fail)
where python >nul 2>nul || (echo Python 3.11+ is required. & goto fail)
call npm ci
if errorlevel 1 goto fail
if not exist .dev.vars copy .dev.vars.example .dev.vars >nul
call npm run db:migrate:local
if errorlevel 1 goto fail
python -m unittest discover -s security -p "test_*.py"
if errorlevel 1 goto fail
echo FRISQ source installed. Reuse your existing scanners; see docs/LOCAL.md for requirements.
echo Double-click 2-START.bat to start the local workspace.
if not defined WEBDOC_NOPAUSE pause
exit /b 0
:fail
echo Installation or verification failed. Review the output. No successful install is claimed.
if not defined WEBDOC_NOPAUSE pause
exit /b 1
