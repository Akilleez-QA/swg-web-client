@echo off
if exist "%~dp0runtime\node.exe" (
    "%~dp0runtime\node.exe" "%~dp0check.js"
) else (
    node.exe "%~dp0check.js"
)
pause
