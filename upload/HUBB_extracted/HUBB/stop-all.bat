@echo off
REM ============================================================================
REM  QUANT PLATFORM — STOP ALL SERVICES (Windows)
REM  Kills any process bound to the three service ports:
REM    3000 (Next.js), 8001 (QuantForge), 3031 (Backtest-svc)
REM ============================================================================
echo Stopping all Quant Platform services...
echo.

FOR %%P IN (3000 8001 3031) DO (
    echo [%%P] Finding processes on port %%P...
    FOR /F "tokens=5" %%A IN ('netstat -ano ^| findstr :%%P ^| findstr LISTENING') DO (
        echo       killing PID %%A
        taskkill /F /PID %%A >nul 2>&1
    )
)

echo.
echo All services stopped.
pause
