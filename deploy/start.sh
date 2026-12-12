#!/usr/bin/env bash
# Runs the FastAPI backend (internal only, 127.0.0.1:8000) and Caddy (public,
# $PORT). If either process exits, the container exits so Railway restarts it.
set -euo pipefail

cd /app/backend
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log &
backend=$!

# Start Caddy only once the backend answers. Railway's health check is "/" (Caddy),
# so starting Caddy first switched traffic to a new deploy while uvicorn was still
# starting, and /api calls got "Bad Gateway" for those seconds. After 60 s Caddy
# starts anyway, so the app itself still loads if the backend is slow.
for _ in $(seq 1 60); do
  if python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=2)" 2>/dev/null; then
    break
  fi
  kill -0 "$backend" 2>/dev/null || exit 1  # the backend crashed while starting
  sleep 1
done

caddy run --config /etc/caddy/Caddyfile --adapter caddyfile &

wait -n
exit $?
