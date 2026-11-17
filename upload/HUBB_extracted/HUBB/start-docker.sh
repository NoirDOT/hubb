#!/usr/bin/env bash
# ─── Start Docker Compose ──────────────────────────────────────────────────
# Builds and starts all services defined in docker-compose.yml
#
# Usage:
#   ./start-docker.sh          # Start all services
#   ./start-docker.sh down     # Stop all services
#   ./start-docker.sh logs     # Tail logs from all services

set -euo pipefail

case "${1:-up}" in
  up)
    echo "🔨 Building and starting all services..."
    docker compose up --build -d
    echo ""
    echo "✅ Services started. Use './start-docker.sh logs' to tail logs."
    echo "   Web app:         http://localhost:3000"
    echo "   QuantForge:      http://localhost:8001"
    echo "   Backtest:        http://localhost:8002"
    echo "   Realtime (WS):   http://localhost:3030"
    ;;
  down)
    echo "⏹️  Stopping all services..."
    docker compose down
    ;;
  logs)
    docker compose logs -f
    ;;
  build)
    echo "🔨 Building all services (no start)..."
    docker compose build
    ;;
  *)
    echo "Usage: $0 {up|down|logs|build}"
    exit 1
    ;;
esac
