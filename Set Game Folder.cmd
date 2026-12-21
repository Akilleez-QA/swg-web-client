@echo off
setlocal DisableDelayedExpansion
powershell.exe -NoProfile -STA -File "%~dp0WebClient.ps1" -ChooseFolder
set "RESULT=%ERRORLEVEL%"
if not "%RESULT%"=="0" pause
exit /b %RESULT%
