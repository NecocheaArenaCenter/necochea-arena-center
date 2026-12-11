@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0nightly-backup.ps1"
exit /b %ERRORLEVEL%

