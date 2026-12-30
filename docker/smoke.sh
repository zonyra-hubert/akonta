#!/usr/bin/env bash
# Smoke test for the containerised stack: `docker compose --profile app up -d --wait` first.
# Checks that the migrations ran, the API reaches PostgreSQL, the worker is still up, the web
# app serves its sign-in page and the test databases exist. CI runs it after building the
# images; run it locally the same way. Respects API_PORT and WEB_PORT like compose.yaml.
set -euo pipefail

API="http://localhost:${API_PORT:-4000}"
WEB="http://localhost:${WEB_PORT:-3000}"

fail() {
  echo "smoke: $*" >&2
  exit 1
}

# The migrations container must have finished, and finished cleanly.
migrate_exit=$(docker compose ps -a --format '{{.ExitCode}}' migrate)
[ "$migrate_exit" = "0" ] || fail "migrate exited with ${migrate_exit:-no status}"

health=$(curl -fsS "$API/health") || fail "$API/health did not answer 200"
echo "api: $health"
case "$health" in
  *'"database":"up"'*) ;;
  *) fail "the API cannot reach PostgreSQL" ;;
esac

# The worker serves no HTTP; it must simply still be running.
[ "$(docker compose ps --status running --format '{{.Service}}' worker)" = "worker" ] ||
  fail "the worker is not running"
echo "worker: running"

status=$(curl -sS -o /dev/null -w '%{http_code}' "$WEB/sign-in")
[ "$status" = "200" ] || fail "$WEB/sign-in answered $status"
echo "web: /sign-in 200"

# Signed-out visitors are sent to sign in, so auth is wired up with the right AUTH_URL.
location=$(curl -sS -o /dev/null -w '%{redirect_url}' "$WEB/dashboard")
case "$location" in
  "$WEB/sign-in"*) echo "web: /dashboard redirects to sign-in" ;;
  *) fail "$WEB/dashboard redirected to '${location}', not to sign-in" ;;
esac

databases=$(docker compose exec -T postgres psql -U akonta -d akonta -p 5432 -tAc \
  "SELECT string_agg(datname, ' ' ORDER BY datname) FROM pg_database WHERE datname LIKE 'akonta%'")
[ "$databases" = "akonta akonta_e2e akonta_test" ] || fail "expected akonta, akonta_e2e and akonta_test, got: $databases"
echo "postgres: $databases"

echo "smoke: ok"
