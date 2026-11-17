#!/usr/bin/env bash
# ─── QuantForge Python Engine startup script ──────────────────────────────
#
# Starts the FastAPI Python engine on port 8001. This is the service that
# backs the vectorbt + nautilus_trader backtest engines, plus the
# vectorized parameter sweep endpoint.
#
# Usage:
#   bash scripts/start-python-engine.sh         # foreground
#   bash scripts/start-python-engine.sh --bg    # background (nohup)
#
# Requires (one-time install):
#   pip install fastapi uvicorn[standard] yfinance vectorbt nautilus_trader
#
# Or use the requirements file:
#   pip install -r mini-services/quantforge-engine/requirements.txt

set -e

ENGINE_DIR="$(cd "$(dirname "$0")/.." && pwd)/mini-services/quantforge-engine"
LOG_FILE="/tmp/python-engine.log"
PID_FILE="/tmp/python-engine.pid"

cd "$ENGINE_DIR"

# Check if already running
if [ -f "$PID_FILE" ] && kill -0 "$(cat $PID_FILE)" 2>/dev/null; then
  OLD_PID=$(cat "$PID_FILE")
  echo "Python engine already running (PID $OLD_PID). Restarting..."
  kill "$OLD_PID" 2>/dev/null || true
  sleep 2
fi

# Pre-flight: check Python + required modules
if ! python3 -c "import fastapi, uvicorn" 2>/dev/null; then
  echo "ERROR: fastapi/uvicorn not installed. Run:"
  echo "  pip install -r $ENGINE_DIR/requirements.txt"
  exit 1
fi

# Optional modules — warn but don't fail
for mod in vectorbt nautilus_trader yfinance; do
  if ! python3 -c "import $mod" 2>/dev/null; then
    echo "WARN: $mod not installed — engine=$mod will fall back to custom"
  fi
done

# Start the server
if [ "$1" = "--bg" ]; then
  echo "Starting Python engine in background (log: $LOG_FILE)..."
  nohup python3 -m uvicorn app.main:app \
    --host 0.0.0.0 --port 8001 \
    > "$LOG_FILE" 2>&1 &
  NEW_PID=$!
  echo "$NEW_PID" > "$PID_FILE"
  echo "Started (PID $NEW_PID). Waiting for /health..."
  sleep 8

  if curl -s http://localhost:8001/api/python/health > /dev/null 2>&1; then
    echo "✓ Python engine healthy"
    curl -s http://localhost:8001/api/python/health | python3 -c "import json, sys; d=json.load(sys.stdin); print(f'  nautilus_trader: {d.get(\"nautilus_trader\", {}).get(\"available\")}'); print(f'  import_errors: {d.get(\"import_errors\")}')"
  else
    echo "✗ Python engine failed to start. Log:"
    tail -20 "$LOG_FILE"
    exit 1
  fi
else
  echo "Starting Python engine in foreground (Ctrl+C to stop)..."
  exec python3 -m uvicorn app.main:app \
    --host 0.0.0.0 --port 8001 \
    --reload
fi

