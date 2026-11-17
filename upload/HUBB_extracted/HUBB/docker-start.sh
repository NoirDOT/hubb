#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# HUBB Quant Platform — Docker Launcher
#
# Starts all Docker containers + the MT5 bridge (Windows-only, runs on host).
# The MT5 bridge cannot run inside Docker because MetaTrader5 requires
# the MT5 terminal, which only runs on Windows.
#
# Usage:
#   ./docker-start.sh          (build + start)
#   ./docker-start.sh --up     (just start, no rebuild)
#   ./docker-start.sh --down   (stop everything)
# ─────────────────────────────────────────────────────────────────────────────

set -e

PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
COMPOSE_FILE="$PROJECT_DIR/docker-compose.yml"

echo "======================================"
echo " QUANT PLATFORM — Docker launcher"
echo " Project: $PROJECT_DIR"
echo "======================================"
echo

# ── Handle flags ────────────────────────────────────────────────────────────
if [ "$1" = "--down" ]; then
  echo "Stopping all containers..."
  docker compose -f "$COMPOSE_FILE" down
  echo "Stopping MT5 bridge..."
  pkill -f "mt5_bridge.py" 2>/dev/null || true
  echo "Done."
  exit 0
fi

# ── Start MT5 bridge on the host (Windows only) ────────────────────────────
echo "[MT5] Starting Python bridge on host (port 5555)..."
MT5_SCRIPT="$PROJECT_DIR/mini-services/mt5-bridge/mt5_bridge.py"
if command -v python3 &>/dev/null; then
  PYTHON=python3
elif command -v python &>/dev/null; then
  PYTHON=python
else
  PYTHON=""
fi

if [ -n "$PYTHON" ] && [ -f "$MT5_SCRIPT" ]; then
  # Check if MetaTrader5 is installed
  if $PYTHON -c "import MetaTrader5" 2>/dev/null; then
    # Start the bridge in background
    $PYTHON "$MT5_SCRIPT" &>/tmp/mt5-bridge-host.log &
    MT5_PID=$!
    echo "[MT5] Bridge started (PID: $MT5_PID) — will auto-connect to MT5 terminal"
  else
    echo "[MT5] MetaTrader5 package not installed. Installing..."
    $PYTHON -m pip install MetaTrader5 fastapi uvicorn pydantic --quiet 2>/dev/null || true
    if $PYTHON -c "import MetaTrader5" 2>/dev/null; then
      $PYTHON "$MT5_SCRIPT" &>/tmp/mt5-bridge-host.log &
      MT5_PID=$!
      echo "[MT5] Bridge started (PID: $MT5_PID)"
    else
      echo "[MT5] ⚠ MetaTrader5 not available (Windows-only). Intraday data will use yfinance fallback."
    fi
  fi
else
  echo "[MT5] ⚠ Python not found. MT5 bridge not started. Intraday data will use yfinance fallback."
fi

echo

# ── Build and start Docker containers ───────────────────────────────────────
if [ "$1" = "--up" ]; then
  echo "Starting containers (no rebuild)..."
  docker compose -f "$COMPOSE_FILE" up -d
else
  echo "[1/2] Building images (first run takes ~3-5 min, after that it's cached)..."
  docker compose -f "$COMPOSE_FILE" build

  echo
  echo "[2/2] Starting containers..."
  docker compose -f "$COMPOSE_FILE" up -d
fi

echo
echo "======================================"
echo " QUANT PLATFORM IS RUNNING"
echo "======================================"
echo
echo "  Web:           http://localhost:3000"
echo "  QuantForge:    http://localhost:8001"
echo "  Backtest-Test:  http://localhost:3031"
echo "  MT5 Bridge:    http://localhost:5555 (host)"
echo
echo "  Logs:  docker compose -f $COMPOSE_FILE logs -f"
echo "  Stop:  $0 --down"
echo
