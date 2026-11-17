@echo off
REM ============================================================================
REM  QUANT PLATFORM — ONE-GO STARTER (Windows)
REM  -----------------------------------------------------------------------
REM  Double-click this file to launch the entire stack:
REM    1. Next.js app        → http://localhost:3000
REM    2. QuantForge engine  → http://localhost:8001  (Python)
REM    3. Backtest service   → http://localhost:3031  (Python)
REM
REM  Each service opens in its OWN window titled with its name.
REM  Close a window to stop that service, or run stop-all.bat to kill everything.
REM ============================================================================
SETLOCAL ENABLEDELAYEDEXPANSION

REM ─── CONFIG ─────────────────────────────────────────────────────────────────
REM Path to the project root. Change this if you moved the project.
SET "PROJECT_ROOT=%~dp0"
IF "%PROJECT_ROOT:~-1%"=="\" SET "PROJECT_ROOT=%PROJECT_ROOT:~0,-1%"

REM ─── CHECK PROJECT EXISTS ────────────────────────────────────────────────────
IF NOT EXIST "%PROJECT_ROOT%\package.json" (
    echo [ERROR] package.json not found in %PROJECT_ROOT%
    echo         Make sure this .bat file lives in the project root.
    pause
    exit /b 1
)

echo ============================================================================
echo  QUANT PLATFORM — starting all services...
echo  Project root: %PROJECT_ROOT%
echo ============================================================================

REM ─── 1. NEXT.JS APP (port 3000) ──────────────────────────────────────────────
echo [1/3] Starting Next.js app on port 3000...
start "Quant Hub - Next.js (3000)" cmd /k "cd /d %PROJECT_ROOT% && bun run dev"

REM ─── 2. QUANTFORGE ENGINE (port 8001) ───────────────────────────────────────
echo [2/3] Starting QuantForge Python engine on port 8001...
IF EXIST "%PROJECT_ROOT%\mini-services\quantforge-engine\.venv\Scripts\activate.bat" (
    start "QuantForge Engine (8001)" cmd /k "cd /d %PROJECT_ROOT%\mini-services\quantforge-engine && call .venv\Scripts\activate.bat && uvicorn app.main:app --host 0.0.0.0 --port 8001 --reload"
) ELSE (
    start "QuantForge Engine (8001)" cmd /k "cd /d %PROJECT_ROOT%\mini-services\quantforge-engine && python -m uvicorn app.main:app --host 0.0.0.0 --port 8001 --reload"
)

REM ─── 3. BACKTEST SERVICE (port 3031) ────────────────────────────────────────
echo [3/3] Starting Backtest service on port 3031...
IF EXIST "%PROJECT_ROOT%\mini-services\backtest-svc\.venv\Scripts\activate.bat" (
    start "Backtest Svc (3031)" cmd /k "cd /d %PROJECT_ROOT%\mini-services\backtest-svc && call .venv\Scripts\activate.bat && uvicorn app.main:app --host 0.0.0.0 --port 3031 --reload"
) ELSE (
    start "Backtest Svc (3031)" cmd /k "cd /d %PROJECT_ROOT%\mini-services\backtest-svc && python -m uvicorn app.main:app --host 0.0.0.0 --port 3031 --reload"
)

echo.
echo ============================================================================
echo  ALL SERVICES LAUNCHED
echo  ───────────────────────────────────────────────────────────────────────────
echo   Next.js app        →  http://localhost:3000
echo   QuantForge engine  →  http://localhost:8001/api/python/health
echo   Backtest service   →  http://localhost:3031/health
echo ───────────────────────────────────────────────────────────────────────────
echo.
echo  Wait ~10s for everything to boot, then open http://localhost:3000
echo  Close each service window to stop it, or run stop-all.bat to kill all.
echo ============================================================================
echo.
pause
ENDLOCAL
