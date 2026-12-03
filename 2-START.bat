@echo off
setlocal
cd /d "%~dp0"
title FRISQ - local workspace
python start_local.py %*
set "RC=%ERRORLEVEL%"
if not defined WEBDOC_NOPAUSE pause
exit /b %RC%
