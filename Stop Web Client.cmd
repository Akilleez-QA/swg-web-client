@echo off
powershell.exe -NoProfile -File "%~dp0WebClient.ps1" -Stop
if errorlevel 1 pause
