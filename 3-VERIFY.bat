@echo off
setlocal
cd /d "%~dp0"
python security\frisq_central.py verify
python -m unittest discover -s security -p "test_*.py"
if errorlevel 1 exit /b 1
python -m unittest discover -s security\original\FRISQ-main\frisq\tests
if errorlevel 1 exit /b 1
call npm run test:all
exit /b %ERRORLEVEL%
