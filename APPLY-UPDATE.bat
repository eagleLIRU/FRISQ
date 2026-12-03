@echo off
setlocal
cd /d "%~dp0"
title FRISQ - verified update
where python >nul 2>&1
if errorlevel 1 (
  echo ERROR: Python is not available on PATH. No files were changed.
  pause
  exit /b 1
)
set PYTHONUTF8=1
set PYTHONUNBUFFERED=1
python -X utf8 "%~dp0repair_update.py"
set "RC=%ERRORLEVEL%"
echo.
echo Exit code: %RC%
echo Full diagnostic log: "%~dp0FRISQ-update.log"
if not "%RC%"=="0" echo Update did not pass verification. Read the error above or share the log.
pause
exit /b %RC%
