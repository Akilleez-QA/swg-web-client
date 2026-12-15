@echo off
powershell.exe -NoProfile -STA -File "%~dp0WebClient.ps1" -ChooseFolder
if errorlevel 1 pause
