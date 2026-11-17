@echo off
REM ============================================================================
REM  QUANT PLATFORM — DOCKER ONE-GO STARTER (Windows)
REM  Double-click to build + launch the entire stack in Docker.
REM    → Next.js app        http://localhost:4040
REM    → QuantForge engine  http://localhost:8001/api/python/health
REM    → Backtest service   http://localhost:3031/health
REM ============================================================================

REM Project root = folder where this .bat lives
SET "PROJECT_ROOT=%~dp0"
IF "%PROJECT_ROOT:~-1%"=="\" SET "PROJECT_ROOT=%PROJECT_ROOT:~0,-1%"

cd /d "%PROJECT_ROOT%"

echo ============================================================================
echo  QUANT PLATFORM — Docker launcher
echo  Project: %PROJECT_ROOT%
echo ============================================================================

REM ─── Check Docker is running ────────────────────────────────────────────────
docker info >nul 2>&1
IF ERRORLEVEL 1 (
    echo [ERROR] Docker is not running. Start Docker Desktop first.
    echo         Look for the Docker whale icon in your system tray.
    pause
    exit /b 1
)

REM ─── Check .env exists ──────────────────────────────────────────────────────
IF NOT EXIST "%PROJECT_ROOT%\.env" (
    echo [WARNING] .env file not found in project root.
    echo           The stack will still run, but API keys will be missing.
    echo           See .env.example for the template.
    echo.
    choice /C YN /M "Continue anyway?"
    IF ERRORLEVEL 2 exit /b 0
)

REM ─── Start MT5 bridge (native Windows process — NOT containerized) ──────────
REM The MetaTrader5 Python package only works on Windows, talking directly to
REM a locally-running MT5 terminal — it can't run inside the Linux Docker
REM containers below. This mini-service (mini-services/mt5-bridge) has to run
REM alongside them as a plain Windows process. Previously this was a manual
REM step nobody remembered to do; now up.bat does it for you.
echo.
echo [MT5 Bridge] Checking...

where bun >nul 2>&1
IF ERRORLEVEL 1 (
    echo [MT5 Bridge] [SKIPPED] bun not found on PATH — MT5 intraday data will be
    echo              unavailable this session ^(yfinance fallback will be used
    echo              instead^). Install bun from https://bun.sh to enable MT5.
    goto :mt5_bridge_done
)

REM Already running? Don't spawn a duplicate — curl exits 0 as long as it got
REM ANY response (even a 503 from a not-yet-connected bridge), which is what
REM we want here: "is something listening on 8002", not "is MT5 connected".
curl -s -o nul --max-time 2 http://localhost:8002/api/mt5/health >nul 2>&1
IF NOT ERRORLEVEL 1 (
    echo [MT5 Bridge] [OK] Already running on port 8002 — skipping spawn.
    goto :mt5_bridge_done
)

echo [MT5 Bridge] Starting in a new window ^(mini-services\mt5-bridge^)...
echo              First run auto-installs Python packages — may take a minute.
start "MT5 Bridge" cmd /k "%PROJECT_ROOT%\mini-services\mt5-bridge\run-bridge.bat"

REM Give it a moment to spin up before the summary banner prints its status.
timeout /t 3 /nobreak >nul

:mt5_bridge_done

REM ─── Build + start ──────────────────────────────────────────────────────────
echo.
echo [1/2] Building images (first run takes ~3-5 min, after that it's cached)...
docker compose up -d --build
IF ERRORLEVEL 1 (
    echo.
    echo [ERROR] Docker compose failed. See output above.
    pause
    exit /b 1
)

echo.
echo [2/2] Waiting for services to come up...
timeout /t 8 /nobreak >nul

echo.
echo ============================================================================
echo  ALL SERVICES UP
echo  ───────────────────────────────────────────────────────────────────────────
echo   Next.js app        ^>  http://localhost:4040
echo   QuantForge engine ^>  http://localhost:8001/api/python/health
echo   Backtest service  ^>  http://localhost:3031/health
echo   MT5 bridge        ^>  http://localhost:8002/api/mt5/health
echo  ───────────────────────────────────────────────────────────────────────────
echo   MT5 bridge check above shows "status: ok" only once BOTH are true:
echo     1. The bridge process connected (see the "MT5 Bridge" window)
echo     2. MT5 terminal is open and logged into a broker account
echo   If it 503s, open MT5 and log in, then re-run this script.
echo  ───────────────────────────────────────────────────────────────────────────
echo.
echo  Logs:           docker compose logs -f web
echo  Stop:           down.bat  (stops containers AND the MT5 Bridge window)
echo  Full reset:     docker compose down -v
echo ============================================================================
echo.
echo Opening http://localhost:4040 in your browser...
start http://localhost:4040
pause
