@echo off
title TraceBack - Windows Installer Builder
cd /d "%~dp0"
echo Installing project dependencies...
call npm install
if errorlevel 1 goto failed
echo Building TraceBack Windows installer...
call npm run dist
if errorlevel 1 goto failed
echo.
echo Build complete. Check the dist folder.
explorer "%~dp0dist"
pause
exit /b 0
:failed
echo.
echo Build failed. Check the error messages above.
pause
exit /b 1
