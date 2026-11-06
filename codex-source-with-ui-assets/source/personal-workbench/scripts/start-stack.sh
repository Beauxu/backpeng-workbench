#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

WORKBENCH_PYTHON="${WORKBENCH_PYTHON:-}"
if [[ -z "$WORKBENCH_PYTHON" ]]; then
  if [[ -x "$ROOT/.venv/bin/python3" ]]; then
    WORKBENCH_PYTHON="$ROOT/.venv/bin/python3"
  else
    WORKBENCH_PYTHON="python3"
  fi
fi

WORKBENCH_DATA_DIR="${WORKBENCH_DATA_DIR:-$ROOT/data}"
OPENLIST_DATA_DIR="${OPENLIST_DATA_DIR:-$WORKBENCH_DATA_DIR/openlist}"
OPENLIST_CONFIG="${OPENLIST_CONFIG:-$OPENLIST_DATA_DIR/config.json}"
OPENLIST_BIN="${OPENLIST_BIN:-openlist}"
WORKBENCH_HERMES_AUTOSTART="${WORKBENCH_HERMES_AUTOSTART:-0}"
WORKBENCH_HERMES_DIR="${WORKBENCH_HERMES_DIR:-$ROOT/../hermes-webui-isolated-20261028}"
WORKBENCH_EKKO_AUTOSTART="${WORKBENCH_EKKO_AUTOSTART:-1}"
WORKBENCH_EKKO_DIR="${WORKBENCH_EKKO_DIR:-$ROOT/../ekko-studio-isolated}"
WORKBENCH_EKKO_DATA_DIR="${WORKBENCH_EKKO_DATA_DIR:-/workspace/ekko-studio-isolated-data}"
WORKBENCH_EKKO_NODE="${WORKBENCH_EKKO_NODE:-$(command -v node || true)}"
WORKBENCH_EKKO_AGENT_ROOT="${WORKBENCH_EKKO_AGENT_ROOT:-$ROOT/../hermes-agent-isolated-v0.22.5}"
WORKBENCH_DB="$WORKBENCH_DATA_DIR/workbench.db"

if ! command -v "$OPENLIST_BIN" >/dev/null 2>&1; then
  echo "OpenList executable not found: $OPENLIST_BIN (set OPENLIST_BIN to its path)." >&2
  exit 127
fi

export WORKBENCH_DATA_DIR
export WORKBENCH_EKKO_DIR WORKBENCH_EKKO_DATA_DIR

# Capability gateway: the local HTTP control plane and the token file the MCP
# bridge reads. Ekko inherits these below, which is what makes Studio inject
# the `workbench-control` server instead of leaving the agent without tools.
WORKBENCH_CONTROL_URL="${WORKBENCH_CONTROL_URL:-http://127.0.0.1:${PORT:-8080}}"
WORKBENCH_CONTROL_TOKEN_FILE="${WORKBENCH_CONTROL_TOKEN_FILE:-$WORKBENCH_DATA_DIR/control.token}"
export WORKBENCH_CONTROL_URL WORKBENCH_CONTROL_TOKEN_FILE
mkdir -p "$WORKBENCH_DATA_DIR" "$OPENLIST_DATA_DIR"
chmod 700 "$WORKBENCH_DATA_DIR" "$OPENLIST_DATA_DIR" 2>/dev/null || true
if [[ "$WORKBENCH_EKKO_AUTOSTART" == "1" ]]; then
  if [[ ! -f "$WORKBENCH_EKKO_DIR/dist/server/index.js" ]]; then
    echo "Ekko Studio production bundle not found: $WORKBENCH_EKKO_DIR/dist/server/index.js" >&2
    exit 2
  fi
  if [[ -z "$WORKBENCH_EKKO_NODE" || ! -x "$WORKBENCH_EKKO_NODE" ]]; then
    echo "Node.js executable not found; set WORKBENCH_EKKO_NODE to the Node 23+ binary." >&2
    exit 2
  fi
  install -d -m 700 "$WORKBENCH_EKKO_DATA_DIR"
  install -d -m 700 "$WORKBENCH_EKKO_DATA_DIR/studio" \
    "$WORKBENCH_EKKO_DATA_DIR/hermes-home" "$WORKBENCH_EKKO_DATA_DIR/home" \
    "$WORKBENCH_EKKO_DATA_DIR/workspace"
fi

# Migrate/initialize the workbench first, before OpenList can create the shared DB.
"$WORKBENCH_PYTHON" -c 'import server; server.initialize_db()'
"$WORKBENCH_PYTHON" "$ROOT/scripts/configure_openlist.py" \
  --config "$OPENLIST_CONFIG" \
  --data-dir "$OPENLIST_DATA_DIR" \
  --database "$WORKBENCH_DB"

# The proxy target is always loopback; only the configured local port varies.
WORKBENCH_OPENLIST_PORT="$("$WORKBENCH_PYTHON" -c 'import json,sys; print(json.load(open(sys.argv[1])).get("scheme", {}).get("http_port", 5244))' "$OPENLIST_CONFIG")"
export WORKBENCH_OPENLIST_PORT

# Forward service-manager shutdowns to both children, including the small
# window between launching the first child and starting the wait loop.
OPENLIST_PID=""
HERMES_PID=""
EKKO_PID=""
WORKBENCH_PID=""

cleanup() {
  trap - EXIT INT TERM
  for pid in "$WORKBENCH_PID" "$EKKO_PID" "$HERMES_PID" "$OPENLIST_PID"; do
    [[ -n "$pid" ]] || continue
    kill "$pid" 2>/dev/null || true
  done
  for pid in "$WORKBENCH_PID" "$EKKO_PID" "$HERMES_PID" "$OPENLIST_PID"; do
    [[ -n "$pid" ]] || continue
    wait "$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

"$OPENLIST_BIN" server \
  --data "$OPENLIST_DATA_DIR" \
  --config "$OPENLIST_CONFIG" \
  --log-std &
OPENLIST_PID=$!
if [[ "$WORKBENCH_HERMES_AUTOSTART" == "1" ]]; then
  if [[ ! -f "$WORKBENCH_HERMES_DIR/server.py" ]]; then
    echo "Hermes WebUI source not found: $WORKBENCH_HERMES_DIR" >&2
    exit 2
  fi
  HERMES_PYTHON="${HERMES_PYTHON:-}"
  if [[ -z "$HERMES_PYTHON" ]]; then
    if [[ -x "$WORKBENCH_HERMES_DIR/.venv/bin/python3" ]]; then
      HERMES_PYTHON="$WORKBENCH_HERMES_DIR/.venv/bin/python3"
    else
      HERMES_PYTHON="$WORKBENCH_PYTHON"
    fi
  fi
  HERMES_WEBUI_HOST="${HERMES_WEBUI_HOST:-127.0.0.1}"
  HERMES_WEBUI_PORT="${HERMES_WEBUI_PORT:-8787}"
  echo "Starting existing Hermes WebUI from $WORKBENCH_HERMES_DIR on $HERMES_WEBUI_HOST:$HERMES_WEBUI_PORT" >&2
  (
    cd "$WORKBENCH_HERMES_DIR"
    exec env HERMES_WEBUI_HOST="$HERMES_WEBUI_HOST" HERMES_WEBUI_PORT="$HERMES_WEBUI_PORT" "$HERMES_PYTHON" server.py
  ) &
  HERMES_PID=$!
fi
if [[ "$WORKBENCH_EKKO_AUTOSTART" == "1" ]]; then
  echo "Starting Ekko Studio from $WORKBENCH_EKKO_DIR on 127.0.0.1:18782 with isolated data in $WORKBENCH_EKKO_DATA_DIR" >&2
  (
    cd "$WORKBENCH_EKKO_DIR"
    exec env -i \
      HOME="$WORKBENCH_EKKO_DATA_DIR/home" \
      PATH="$PATH" \
      NODE_ENV=production \
      BIND_HOST=127.0.0.1 \
      PORT=18782 \
      HERMES_WEB_UI_HOME="$WORKBENCH_EKKO_DATA_DIR/studio" \
      HERMES_HOME="$WORKBENCH_EKKO_DATA_DIR/hermes-home" \
      WORKSPACE_BASE="$WORKBENCH_EKKO_DATA_DIR/workspace" \
      UPLOAD_DIR="$WORKBENCH_EKKO_DATA_DIR/studio/upload" \
      HERMES_AGENT_ROOT="$WORKBENCH_EKKO_AGENT_ROOT" \
      HERMES_WEB_UI_DISABLE_GATEWAY_AUTOSTART=1 \
      HERMES_WEB_UI_MCP_TOOLSETS=api,workbench \
      HERMES_WEB_UI_ALLOW_TRANSIENT_MCP_AUTOINJECT=0 \
      HERMES_LAN_DISCOVERY_ENABLED=0 \
      WORKBENCH_CONTROL_SRC="$ROOT" \
      WORKBENCH_CONTROL_URL="$WORKBENCH_CONTROL_URL" \
      WORKBENCH_CONTROL_TOKEN_FILE="$WORKBENCH_CONTROL_TOKEN_FILE" \
      WORKBENCH_CONTROL_PYTHON="$WORKBENCH_PYTHON" \
      "$WORKBENCH_EKKO_NODE" dist/server/index.js
  ) &
  EKKO_PID=$!
  EKKO_READY=0
  for _ in $(seq 1 60); do
    if ! kill -0 "$EKKO_PID" 2>/dev/null; then
      break
    fi
    if "$WORKBENCH_PYTHON" -c 'import urllib.request; urllib.request.urlopen("http://127.0.0.1:18782/health", timeout=1).read()' >/dev/null 2>&1; then
      EKKO_READY=1
      break
    fi
    sleep 1
  done
  if [[ "$EKKO_READY" != "1" ]]; then
    echo "Ekko Studio did not become healthy on loopback port 18782." >&2
    exit 1
  fi
fi
"$WORKBENCH_PYTHON" "$ROOT/server.py" &
WORKBENCH_PID=$!

status=0
wait_args=("$OPENLIST_PID" "$WORKBENCH_PID")
[[ -n "$HERMES_PID" ]] && wait_args+=("$HERMES_PID")
[[ -n "$EKKO_PID" ]] && wait_args+=("$EKKO_PID")
wait -n "${wait_args[@]}" || status=$?
exit "$status"
