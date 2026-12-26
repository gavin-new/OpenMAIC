@echo off
rem Stop OpenMAIC: web app on port 3000, then PostgreSQL.
setlocal EnableExtensions
title OpenMAIC stop
set "PGDATA=E:\OpenMAIC\pgdata"
set "PGBIN=E:\pg16\pgsql\bin"

echo [1/2] stopping web app on port 3000 ...
for /f "tokens=5" %%P in ('netstat -ano ^| findstr /C:":3000" ^| findstr /I "LISTENING"') do (
    taskkill /PID %%P /T /F >nul 2>&1
    echo       killed pid %%P
)

echo [2/2] stopping PostgreSQL ...
"%PGBIN%\pg_ctl.exe" -D "%PGDATA%" -m fast stop
echo done.
pause