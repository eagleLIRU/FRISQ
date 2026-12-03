@echo off
setlocal
cd /d "%~dp0"
echo Close any running FRISQ server before continuing.
pause
python "%~dp0apply_ui.py"
if errorlevel 1 (
 echo Update did not complete. See the message above.
 pause
 exit /b 1
)
cd /d "C:\Security\FRISQ-Final"
call 2-START.bat
