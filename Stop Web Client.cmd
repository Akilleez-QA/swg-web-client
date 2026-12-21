@echo off
setlocal DisableDelayedExpansion
powershell.exe -NoProfile -File "%~dp0WebClient.ps1" -Stop
set "RESULT=%ERRORLEVEL%"
if not "%RESULT%"=="0" pause
exit /b %RESULT%
