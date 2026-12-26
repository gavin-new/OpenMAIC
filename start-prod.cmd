@echo off
rem OpenMAIC ????????? pnpm build?
set "PATH=%LOCALAPPDATA%\Programs\nodejs;%PATH%"
cd /d E:\OpenMAIC
echo [%date% %time%] starting prod server >> "E:\OpenMAIC\.dev.log"
call pnpm start >> "E:\OpenMAIC\.dev.log" 2>&1
