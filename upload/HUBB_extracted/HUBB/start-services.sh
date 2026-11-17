#!/bin/bash
# Self-detaching service launcher

PROJECT_DIR="/home/z/my-project"

# Start Next.js dev server
cd "$PROJECT_DIR"
nohup node node_modules/.bin/next dev -p 3000 > "$PROJECT_DIR/dev.log" 2>&1 &
NEXT_PID=$!
echo "$NEXT_PID" > "$PROJECT_DIR/.next-dev.pid"

# Start quantforge-engine
cd "$PROJECT_DIR/mini-services/quantforge-engine"
nohup python3 -m uvicorn app.main:app --host 0.0.0.0 --port 8001 > "$PROJECT_DIR/quantforge-engine.log" 2>&1 &
QF_PID=$!
echo "$QF_PID" > "$PROJECT_DIR/.quantforge-engine.pid"

# Start backtest-svc
cd "$PROJECT_DIR/mini-services/backtest-svc"
nohup python3 -m uvicorn app.main:app --host 0.0.0.0 --port 3031 > "$PROJECT_DIR/backtest-svc.log" 2>&1 &
BS_PID=$!
echo "$BS_PID" > "$PROJECT_DIR/.backtest-svc.pid"

echo "Started: next=$NEXT_PID, quantforge=$QF_PID, backtest=$BS_PID"
