#!/bin/bash
cd /home/z/my-project
while true; do
  echo "[watchdog] Starting dev server..."
  bun run dev > /dev/null 2>&1
  EXIT_CODE=$?
  echo "[watchdog] Dev server exited with code $EXIT_CODE, restarting in 3s..."
  sleep 3
done
