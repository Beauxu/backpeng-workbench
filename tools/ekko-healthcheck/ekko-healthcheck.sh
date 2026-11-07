#!/bin/bash
# Ekko health probe.
#
# Ekko can wedge without exiting: the process stays alive, the port stays in
# LISTEN, memory and CPU look fine, but the libuv loop stops accepting. systemd
# never sees a failure because the unit never dies. This probe turns "wedged"
# into something systemd can act on.
#
# A wedged Ekko answers nothing at all, so any HTTP status (200/401/404) means
# the event loop is alive. Only curl's 000 — timeout or refused — counts as a
# failure. Three consecutive failures inside the window trigger a restart; a
# ten minute cooldown keeps a flapping service from restarting in a loop.

set -u

PROBE_URL="http://127.0.0.1:18782/api/health"
PROBE_TIMEOUT=5
MAX_FAILS=3
COOLDOWN=600
STATE_DIR="/run/ekko-healthcheck"
FAIL_FILE="$STATE_DIR/fails"
STAMP_FILE="$STATE_DIR/last_restart"
UNIT="wb-stack.service"

mkdir -p "$STATE_DIR"
now=$(date +%s)

if [ -f "$STAMP_FILE" ]; then
  last=$(cat "$STAMP_FILE" 2>/dev/null || echo 0)
  case "$last" in
    ''|*[!0-9]*) last=0 ;;
  esac
  if [ $((now - last)) -lt "$COOLDOWN" ]; then
    logger -t ekko-healthcheck "skip: cooldown, $((COOLDOWN - (now - last)))s remaining"
    exit 0
  fi
fi

code=$(curl -s -o /dev/null -m "$PROBE_TIMEOUT" -w '%{http_code}' "$PROBE_URL" 2>/dev/null)
code=${code:-000}

if [ "$code" != "000" ]; then
  echo 0 > "$FAIL_FILE"
  exit 0
fi

fails=$(cat "$FAIL_FILE" 2>/dev/null || echo 0)
case "$fails" in
  ''|*[!0-9]*) fails=0 ;;
esac
fails=$((fails + 1))
echo "$fails" > "$FAIL_FILE"
logger -t ekko-healthcheck "probe failed ${fails}/${MAX_FAILS}: no HTTP response from ${PROBE_URL}"

if [ "$fails" -ge "$MAX_FAILS" ]; then
  logger -t ekko-healthcheck "restarting ${UNIT} after ${fails} consecutive failures"
  date +%s > "$STAMP_FILE"
  echo 0 > "$FAIL_FILE"
  systemctl restart "$UNIT"
fi