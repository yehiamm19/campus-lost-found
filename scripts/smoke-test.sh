#!/usr/bin/env bash
# Smoke test for the Campus Lost & Found vertical slice.
#
# What it does: health check -> anonymous create rejected (401) -> register a user
#               -> create an item (POST with session cookie) -> read it back (GET by id)
#               -> confirm it appears in the list -> confirm invalid input is rejected.
# Input:    $1 = base URL of the application (default http://localhost:8080)
#           e.g. ./scripts/smoke-test.sh http://<EC2-public-IP>
# Expected: every line prints "PASS" and the script exits with code 0.
# Needs:    bash + curl (Git Bash on Windows, or any Linux shell such as EC2).
# Note:     creates ONE synthetic user and ONE real test record ("Smoke test umbrella").

set -euo pipefail

BASE_URL="${1:-http://localhost:8080}"
BASE_URL="${BASE_URL%/}"
FAILURES=0
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
COOKIE_JAR="$TMP_DIR/cookies.txt"

pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; FAILURES=$((FAILURES + 1)); }

command -v curl >/dev/null 2>&1 || { echo "curl is required but not installed." >&2; exit 2; }

echo "Testing $BASE_URL"

# 1. Health: the app answers and can reach PostgreSQL.
health=$(curl -s --max-time 10 "$BASE_URL/api/health" || true)
if [[ "$health" == *'"database":"connected"'* ]]; then pass "health check ($health)"; else fail "health check (got: ${health:-no response})"; fi

# 2. Anonymous visitors cannot create reports.
today=$(date +%F)
body='{"title":"Smoke test umbrella","description":"Blue umbrella created by smoke-test.sh","category":"Accessories","type":"LOST","location":"Main gate","contact_phone":"+20 100 000 0000","date_reported":"'"$today"'"}'
anon=$(curl -s --max-time 10 -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/items" -H 'Content-Type: application/json' -d "$body" || true)
if [[ "$anon" == "401" ]]; then pass "anonymous report rejected -> HTTP 401"; else fail "anonymous report expected 401, got $anon"; fi

# 3. Register a normal user (also starts a session cookie).
stamp="$(date +%s)-$RANDOM"
reg_body='{"name":"Smoke Test User","email":"smoke-'"$stamp"'@campus.local","student_id":"smoke-'"$stamp"'","password":"SmokePass123!"}'
reg=$(curl -s --max-time 15 -c "$COOKIE_JAR" -w '\n%{http_code}' -X POST "$BASE_URL/api/auth/register" -H 'Content-Type: application/json' -d "$reg_body" || true)
if [[ "$(echo "$reg" | tail -n1)" == "201" ]] && echo "$reg" | grep -q '"role":"user"'; then pass "register user -> HTTP 201 (role user)"; else fail "register user ($reg)"; fi

# 4. Create a LOST item as the signed-in user.
created=$(curl -s --max-time 10 -b "$COOKIE_JAR" -w '\n%{http_code}' -X POST "$BASE_URL/api/items" -H 'Content-Type: application/json' -d "$body" || true)
code=$(echo "$created" | tail -n1)
json=$(echo "$created" | sed '$d')
id=$(echo "$json" | sed -n 's/^{"id":\([0-9]*\),.*/\1/p')
if [[ "$code" == "201" && -n "$id" ]]; then pass "create item -> HTTP 201, id=$id"; else fail "create item (HTTP $code: $json)"; exit 1; fi

# 5. Retrieve it by id (public read, with contact phone and owner name).
if [[ -n "${id:-}" ]]; then
  got=$(curl -s --max-time 10 -w '\n%{http_code}' "$BASE_URL/api/items/$id" || true)
  if [[ "$(echo "$got" | tail -n1)" == "200" ]] && echo "$got" | grep -q 'Smoke test umbrella' && echo "$got" | grep -q '"contact_phone":"+20 100 000 0000"'; then pass "retrieve item $id -> HTTP 200 (phone present)"; else fail "retrieve item $id ($got)"; fi

  # 6. It appears in a filtered list.
  list=$(curl -s --max-time 10 "$BASE_URL/api/items?search=Smoke%20test&type=LOST" || true)
  if [[ "$list" == *"\"id\":$id,"* ]]; then pass "item $id appears in search results"; else fail "item $id missing from search results"; fi
fi

# 7. Invalid input is rejected by backend validation.
bad=$(curl -s --max-time 10 -b "$COOKIE_JAR" -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/items" -H 'Content-Type: application/json' -d '{"title":"","type":"STOLEN"}' || true)
if [[ "$bad" == "400" ]]; then pass "invalid item rejected -> HTTP 400"; else fail "invalid item expected 400, got $bad"; fi

echo
if [[ $FAILURES -eq 0 ]]; then echo "All checks passed."; else echo "$FAILURES check(s) failed."; fi
exit $FAILURES
