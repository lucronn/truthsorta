#!/usr/bin/env bash
# Start Truth Trump feed relay on Kali + refresh Vercel TRUTH_RELAY_BASE.
# Usage (from Mac):
#   ./scripts/start-trump-feed-relay.sh
# Or on Kali:
#   ~/bin/start-trump-feed.sh

set -euo pipefail

REMOTE_HOST="${TRUMP_FEED_SSH:-kali}"
REMOTE_DIR="${TRUMP_FEED_REMOTE_DIR:-$HOME/truth-trump-feed}"
PORT="${TRUMP_FEED_PORT:-8787}"
UPDATE_VERCEL="${UPDATE_VERCEL:-1}"
PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

if [[ "$(uname -s)" == "Darwin" ]] || [[ "${TRUMP_FEED_VIA_SSH:-1}" == "1" ]]; then
  # Running on Mac → drive Kali over SSH
  echo "[*] Ensuring relay on ${REMOTE_HOST}…"
  # shellcheck disable=SC2029
  RELAY_URL=$(ssh "$REMOTE_HOST" "TRUMP_FEED_PORT=$PORT bash -s" <<'REMOTE'
set -euo pipefail
DIR="${HOME}/truth-trump-feed"
PORT="${TRUMP_FEED_PORT:-8787}"
LOG_FEED="/tmp/trump-feed.log"
LOG_CF="/tmp/cloudflared-trump-feed.log"
PID_FEED="/tmp/trump-feed.pid"
PID_CF="/tmp/cloudflared-trump-feed.pid"

mkdir -p "$DIR"
cd "$DIR"

if [[ ! -d .venv ]]; then
  python3 -m venv .venv
fi
# shellcheck disable=SC1091
source .venv/bin/activate
pip -q install -r requirements.txt

# Stop previous feed/quick-tunnel only (do not touch system cloudflared.service)
if [[ -f "$PID_FEED" ]] && kill -0 "$(cat "$PID_FEED")" 2>/dev/null; then
  kill "$(cat "$PID_FEED")" 2>/dev/null || true
fi
if [[ -f "$PID_CF" ]] && kill -0 "$(cat "$PID_CF")" 2>/dev/null; then
  kill "$(cat "$PID_CF")" 2>/dev/null || true
fi
pkill -f "uvicorn app.main:app --host 127.0.0.1 --port ${PORT}" 2>/dev/null || true
pkill -f "cloudflared tunnel --url http://127.0.0.1:${PORT}" 2>/dev/null || true
sleep 1

set -a
# shellcheck disable=SC1091
source .env
set +a
export TRUTH_PREFER_HTTPX="${TRUTH_PREFER_HTTPX:-1}"

nohup uvicorn app.main:app --host 127.0.0.1 --port "$PORT" >"$LOG_FEED" 2>&1 &
echo $! >"$PID_FEED"
sleep 2

code=$(curl -sS -o /tmp/trump-health.json -w '%{http_code}' "http://127.0.0.1:${PORT}/health" || true)
if [[ "$code" != "200" ]]; then
  echo "[-] feed health HTTP $code" >&2
  tail -40 "$LOG_FEED" >&2 || true
  exit 1
fi

: >"$LOG_CF"
nohup cloudflared tunnel --url "http://127.0.0.1:${PORT}" --no-autoupdate >"$LOG_CF" 2>&1 &
echo $! >"$PID_CF"

RELAY=""
for _ in $(seq 1 30); do
  RELAY=$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG_CF" | tail -1 || true)
  if [[ -n "$RELAY" ]]; then
    break
  fi
  sleep 1
done
if [[ -z "$RELAY" ]]; then
  echo "[-] cloudflared URL not found" >&2
  tail -40 "$LOG_CF" >&2 || true
  exit 1
fi

# smoke through tunnel
curl -sS -o /dev/null -w '' --max-time 20 "$RELAY/health" || true
echo "$RELAY"
REMOTE
)
  echo "[+] relay=$RELAY_URL"

  if [[ "$UPDATE_VERCEL" == "1" ]]; then
    echo "[*] Updating Vercel TRUTH_RELAY_BASE…"
    cd "$PROJECT_DIR"
    # Force-set production env without echoing secret values beyond the public tunnel URL
    printf '%s' "$RELAY_URL" | vercel env add TRUTH_RELAY_BASE production --force >/dev/null
    echo "[*] Redeploying production…"
    vercel deploy --prod --yes >/tmp/trump-feed-vercel-deploy.log
    PROD_URL=$(grep -oE 'https://truth-trump-feed[a-z0-9.-]*\.vercel\.app' /tmp/trump-feed-vercel-deploy.log | tail -1 || true)
    echo "[+] vercel=${PROD_URL:-https://truth-trump-feed.vercel.app}"
    curl -sS -o /tmp/vercel-health.json -w "vercel_health=%{http_code}\n" --max-time 30 \
      https://truth-trump-feed.vercel.app/health || true
    head -c 200 /tmp/vercel-health.json 2>/dev/null; echo
  fi
  echo "[+] done"
  exit 0
fi

echo "Run this script from the Mac (it SSHs to kali), or set TRUMP_FEED_VIA_SSH=0 on Kali with the remote block extracted." >&2
exit 2
