#!/usr/bin/env zsh
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

ROOT="/Users/alaghu/quant-trading"
UI_DIR="${ROOT}/ui-app"
HOST="127.0.0.1"
PORT="3010"
LOG_FILE="/tmp/cdx-ui-3010.log"

listener_pids() {
  /usr/sbin/lsof -tiTCP:"${PORT}" -sTCP:LISTEN 2>/dev/null || true
}

stop_graceful() {
  local pids
  pids="$(listener_pids)"
  if [ -z "$pids" ]; then
    echo "Port ${PORT} is already stopped."
    return 0
  fi

  echo "Gracefully stopping PID(s) on ${HOST}:${PORT}: ${pids}"
  kill -TERM $pids 2>/dev/null || true

  for _ in $(seq 1 20); do
    sleep 0.25
    if [ -z "$(listener_pids)" ]; then
      echo "Stopped cleanly."
      return 0
    fi
  done

  pids="$(listener_pids)"
  if [ -n "$pids" ]; then
    echo "Still listening after 5s; sending SIGKILL to: ${pids}"
    kill -KILL $pids 2>/dev/null || true
    sleep 0.5
  fi
}

start_server() {
  cd "${UI_DIR}"
  if [ ! -f .next/BUILD_ID ]; then
    echo "No .next build found; running typecheck + build..."
    npm run typecheck
    npm run build
  fi

  nohup npx next start -H "${HOST}" -p "${PORT}" > "${LOG_FILE}" 2>&1 < /dev/null &
  sleep 2

  if [ -z "$(listener_pids)" ]; then
    echo "Failed to start on ${HOST}:${PORT}. Tail of ${LOG_FILE}:"
    /usr/bin/tail -n 30 "${LOG_FILE}" || true
    return 1
  fi

  echo "Listening on ${HOST}:${PORT} (PID(s): $(listener_pids | tr '\n' ' '))"
}

smoke_check() {
  local py="${ROOT}/.venv/bin/python"
  if [ ! -x "$py" ]; then
    py="/usr/bin/python3"
  fi
  "$py" - << 'PY'
import urllib.request, urllib.error
base = "http://127.0.0.1:3010"
for path in ["/cdx", "/paper", "/strategy"]:
    try:
        with urllib.request.urlopen(base + path, timeout=5) as r:
            print(f"GET {path} -> {r.status}")
    except urllib.error.HTTPError as e:
        print(f"GET {path} -> HTTP {e.code}")
    except Exception as e:
        print(f"GET {path} -> ERR {e}")
PY
}

cmd="${1:-restart}"
case "$cmd" in
  stop)
    stop_graceful
    ;;
  start)
    if [ -n "$(listener_pids)" ]; then
      echo "Already listening on ${HOST}:${PORT} (PID(s): $(listener_pids | tr '\n' ' '))"
    else
      start_server
      smoke_check
    fi
    ;;
  restart)
    stop_graceful
    start_server
    smoke_check
    ;;
  status)
    pids="$(listener_pids)"
    if [ -n "$pids" ]; then
      echo "UP on ${HOST}:${PORT} (PID(s): ${pids})"
    else
      echo "DOWN on ${HOST}:${PORT}"
    fi
    ;;
  *)
    echo "Usage: $0 {start|stop|restart|status}"
    exit 2
    ;;
esac
