@echo off
setlocal EnableExtensions
set "PGBIN=E:\pg16\pgsql\bin"
set "PROJ=E:\OpenMAIC"
for /f "tokens=2 delims==" %%I in (') do rem
for /f %%D in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"') do set "STAMP=%%D"
set "OUT=%PROJ%\backups\%STAMP%"
mkdir "%OUT%" 2>nul
echo Backing up database to %OUT% ...
"%PGBIN%\pg_dump.exe" -h 127.0.0.1 -p 5432 -U openmaic -d openmaic -Fc -f "%OUT%\openmaic.dump"
if errorlevel 1 ( echo [ERROR] pg_dump failed & pause & exit /b 1 )
robocopy "%PROJ%\data" "%OUT%\data" /E /NFL /NDL /NJH /NJS >nul
echo Done. Backup at %OUT%
echo Restore: pg_restore -h 127.0.0.1 -U openmaic -d openmaic --clean --if-exists "%OUT%\openmaic.dump"
pause
