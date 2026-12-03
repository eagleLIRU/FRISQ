@echo off
setlocal
set "FRISQ_HOME=C:\Security"
set "PATH=C:\Security\Environment\Scripts;%PATH%"
set "CONTROLLER=%~dp0frisq_central.py"
if not exist "%CONTROLLER%" set "CONTROLLER=C:\Security\Scripts\frisq_central.py"
if exist "C:\Security\Environment\Scripts\python.exe" (
  "C:\Security\Environment\Scripts\python.exe" "%CONTROLLER%" %*
) else (
  python "%CONTROLLER%" %*
)
exit /b %errorlevel%
