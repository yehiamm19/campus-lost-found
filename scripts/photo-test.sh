#!/usr/bin/env bash
# Photo feature test: up to 5 photos per item, 5 MB each, converted to WebP,
# thumbnails/presigned URLs work, deleting removes the old object, bad input rejected.
#
# Input:    $1 = base URL of the application (default http://localhost:8080)
# Expected: every line prints "PASS" and the script exits 0.
# Needs:    bash + curl (Git Bash on Windows, or EC2/Linux).
# Note:     creates ONE synthetic test item with 5 photos at the end.

set -euo pipefail

BASE_URL="${1:-http://localhost:8080}"
BASE_URL="${BASE_URL%/}"
FAILURES=0
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
COOKIE_JAR="$TMP_DIR/cookies.txt"

pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; FAILURES=$((FAILURES + 1)); }
count_of() { printf '%s' "$1" | grep -o '"photo_count":[0-9]*' | head -1 | cut -d: -f2; }
field_of() { printf '%s' "$1" | grep -o "\"$2\":\"[^\"]*\"" | head -1 | cut -d'"' -f4; }

command -v curl >/dev/null 2>&1 || { echo "curl is required but not installed." >&2; exit 2; }

# A valid 96x72 PNG embedded as base64 so the test needs no extra tools.
base64 -d > "$TMP_DIR/sample.png" <<'PNGDATA'
iVBORw0KGgoAAAANSUhEUgAAAGAAAABICAIAAACGBWc0AAAAyElEQVR4nO3aoRGDQBRF0YVJMamDCtDUlDqiUwG1pYLsFREgzrHf3XnyL8/jNfhtndwQqFlQECgIFAQKAgWBgkDhMT+fx2dcZHvv4wYsKAgUBAoCBYGCQEGgIFAQKAgUBAoCBYGCQEGgIFAQKAgUBAoCBYGCQEGgIFAQKAgUBAoCBYGCQP+9v2z3+EG5kAUFgYJAQaAgUBAoCBQECgIFgYJAQaAgUBAoCBQECgIFgYJAQaAgUBAoCBQECgIFgYJAQaAgUBBozH0BT+sF2lUz96oAAAAASUVORK5CYII=
PNGDATA
echo "this is not an image" > "$TMP_DIR/not-image.txt"
dd if=/dev/zero of="$TMP_DIR/too-big.jpg" bs=1048576 count=6 >/dev/null 2>&1

echo "Testing $BASE_URL"

# 1. Register a test user (starts a session cookie), then create a synthetic item.
stamp="$(date +%s)-$RANDOM"
reg_body='{"name":"Photo Test User","email":"photo-'"$stamp"'@campus.local","student_id":"photo-'"$stamp"'","password":"PhotoPass123!"}'
curl -s --max-time 15 -c "$COOKIE_JAR" -o /dev/null -X POST "$BASE_URL/api/auth/register" -H 'Content-Type: application/json' -d "$reg_body" || true
today=$(date +%F)
title="Photo test item $(date +%s)"
body='{"title":"'"$title"'","description":"Synthetic item created by photo-test.sh","category":"Other","type":"LOST","location":"Test bench","contact_phone":"+20 100 111 2222","date_reported":"'"$today"'"}'
created=$(curl -s --max-time 15 -b "$COOKIE_JAR" -w '\n%{http_code}' -X POST "$BASE_URL/api/items" -H 'Content-Type: application/json' -d "$body" || true)
code=$(echo "$created" | tail -n1)
json=$(echo "$created" | sed '$d')
id=$(echo "$json" | sed -n 's/^{"id":\([0-9]*\),.*/\1/p')
if [[ "$code" == "201" && -n "$id" ]]; then pass "create item -> HTTP 201, id=$id"; else fail "create item (HTTP $code: $json)"; exit 1; fi

# 2. Upload two photos at once (multipart field "photos").
resp=$(curl -s --max-time 30 -b "$COOKIE_JAR" -w '\n%{http_code}' -X POST "$BASE_URL/api/items/$id/photos" \
  -F "photos=@$TMP_DIR/sample.png" -F "photos=@$TMP_DIR/sample.png" || true)
code=$(echo "$resp" | tail -n1); json=$(echo "$resp" | sed '$d')
if [[ "$code" == "200" && "$(count_of "$json")" == "2" ]]; then pass "upload 2 photos -> count=2"; else fail "upload 2 photos (HTTP $code: $json)"; fi
if printf '%s' "$json" | grep -q '"content_type":"image/webp"'; then pass "stored as image/webp"; else fail "response does not report WebP"; fi

# 3. Fetch the first thumbnail/presigned URL.
url=$(printf '%s' "$json" | grep -o '"url":"[^"]*"' | head -1 | cut -d'"' -f4)
full_url="$url"; [[ "$url" == /* ]] && full_url="$BASE_URL$url"
headers="$TMP_DIR/photo.headers"
if [[ -n "$url" ]]; then
  fetch_code=$(curl -s --max-time 20 -D "$headers" -o "$TMP_DIR/photo.webp" -w '%{http_code}' "$full_url" || true)
  if [[ "$fetch_code" == "200" ]] && grep -qi 'content-type: image/webp' "$headers"; then pass "fetch photo URL -> HTTP 200 image/webp"; else fail "fetch photo URL (HTTP $fetch_code)"; fi
else fail "no photo URL in response"; fi

# 4. Reject non-image and oversized files.
bad=$(curl -s -b "$COOKIE_JAR" -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/items/$id/photos" -F "photos=@$TMP_DIR/not-image.txt" || true)
if [[ "$bad" == "400" ]]; then pass "non-image rejected -> HTTP 400"; else fail "non-image expected 400, got $bad"; fi
big=$(curl -s -b "$COOKIE_JAR" -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/items/$id/photo" -F "photo=@$TMP_DIR/too-big.jpg" || true)
if [[ "$big" == "413" ]]; then pass "file over 5 MB rejected -> HTTP 413"; else fail "over 5 MB expected 413, got $big"; fi

# 5. Add three more (total 5), then a sixth must be rejected.
resp=$(curl -s --max-time 30 -b "$COOKIE_JAR" -w '\n%{http_code}' -X POST "$BASE_URL/api/items/$id/photos" \
  -F "photos=@$TMP_DIR/sample.png" -F "photos=@$TMP_DIR/sample.png" -F "photos=@$TMP_DIR/sample.png" || true)
code=$(echo "$resp" | tail -n1); json=$(echo "$resp" | sed '$d')
if [[ "$code" == "200" && "$(count_of "$json")" == "5" ]]; then pass "reach the limit of 5 photos"; else fail "reach 5 photos (HTTP $code: $json)"; fi
sixth=$(curl -s --max-time 30 -b "$COOKIE_JAR" -w '\n%{http_code}' -X POST "$BASE_URL/api/items/$id/photos" -F "photos=@$TMP_DIR/sample.png" || true)
if [[ "$(echo "$sixth" | tail -n1)" == "400" ]]; then pass "6th photo rejected -> HTTP 400"; else fail "6th photo expected 400: $sixth"; fi

# 6. Delete one photo: count drops to 4 and the old URL no longer works.
first_photo=$(printf '%s' "$json" | grep -o '"photos":\[{"id":[0-9]*' | head -1 | sed 's/.*://')
first_url=$(printf '%s' "$json" | grep -o '"url":"[^"]*"' | head -1 | cut -d'"' -f4)
old_url="$first_url"; [[ "$first_url" == /* ]] && old_url="$BASE_URL$first_url"
resp=$(curl -s --max-time 20 -b "$COOKIE_JAR" -w '\n%{http_code}' -X DELETE "$BASE_URL/api/items/$id/photos/$first_photo" || true)
code=$(echo "$resp" | tail -n1); json=$(echo "$resp" | sed '$d')
if [[ "$code" == "200" && "$(count_of "$json")" == "4" ]]; then pass "delete photo -> count=4"; else fail "delete photo (HTTP $code: $json)"; fi
gone_code=$(curl -s -o /dev/null -w '%{http_code}' "$old_url" || true)
if [[ "$gone_code" != "200" ]]; then pass "deleted photo URL no longer served (HTTP $gone_code)"; else fail "deleted photo URL still served"; fi

echo
if [[ $FAILURES -eq 0 ]]; then echo "All photo checks passed."; else echo "$FAILURES photo check(s) failed."; fi
exit $FAILURES

