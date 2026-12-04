#!/bin/sh
# Start the app: install dependencies, build the web page, serve both on http://127.0.0.1:8000
set -e
src="$(cd "$(dirname "$0")/.." && pwd)"
port="${PORT:-8000}"
url="http://127.0.0.1:$port"

if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "端口 $port 已被占用。换一个：PORT=8010 $0" >&2
  exit 1
fi

(cd "$src/frontend" && npm install --silent --no-audit --no-fund && npm run build --silent)
cd "$src/backend"
uv sync --quiet

if [ -z "$NO_OPEN" ]; then
  (until curl -s -o /dev/null "$url"; do sleep 0.5; done; open "$url") &
fi
echo "打开 ${url}（按 Ctrl+C 停止）"
exec uv run uvicorn --factory app.main:create_app --host 127.0.0.1 --port "$port"
