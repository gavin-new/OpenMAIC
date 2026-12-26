@echo off
rem ?????????8GB ???????? Node ??
set "PATH=%LOCALAPPDATA%\Programs\nodejs;%PATH%"
set "NODE_OPTIONS=--max-old-space-size=4096"
cd /d E:\OpenMAIC
echo [%date% %time%] building >> "E:\OpenMAIC\.build.log"
call pnpm build >> "E:\OpenMAIC\.build.log" 2>&1
echo Build finished. Press any key to close.
pause >nul
