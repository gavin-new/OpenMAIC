@echo off
rem OpenMAIC one-click launcher.
rem Database and web app run in the background (hidden windows).
rem This window closes itself when done; closing it never stops the service.
setlocal EnableExtensions
title OpenMAIC launcher

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\launch.ps1"

exit /b 0