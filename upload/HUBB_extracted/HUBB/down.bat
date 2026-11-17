@echo off
REM ============================================================================
REM  QUANT PLATFORM — DOCKER STOP (Windows)
REM  Stops all containers, preserves the SQLite volume (so your data survives).
REM ============================================================================
SET "PROJECT_ROOT=%~dp0"
IF "%PROJECT_ROOT:~-1%"=="\" SET "PROJECT_ROOT=%PROJECT_ROOT:~0,-1%"

cd /d "%PROJECT_ROOT%"

echo Stopping all Quant Platform containers...
docker compose down

echo Stopping MT5 Bridge (if running)...
taskkill /FI "WINDOWTITLE eq MT5 Bridge*" /T /F >nul 2>&1
IF ERRORLEVEL 1 (
    echo   (no MT5 Bridge window found — nothing to stop^)
) ELSE (
    echo   MT5 Bridge window closed.
)

echo.
echo All containers stopped. Database volume preserved.
echo To wipe the database too, run: docker compose down -v
pause
