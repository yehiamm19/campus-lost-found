#!/usr/bin/env bash
# Accounts & permissions test: register/login/logout, owner-only management,
# admin account management (create, role change, delete), admin item edit/delete,
# and cookie/role safety checks.
#
# Input:    $1 = base URL (default http://localhost:8080)
# Env:      ADMIN_EMAIL / ADMIN_PASSWORD (defaults match the app bootstrap defaults)
# Needs:    bash + curl. Creates synthetic users/items (use the default local stack or
#           run after a fresh phase-2 reset; do not run on production data).

set -euo pipefail

BASE_URL="${1:-http://localhost:8080}"
BASE_URL="${BASE_URL%/}"
ADMIN_EMAIL="${ADMIN_EMAIL:-admin@campus.local}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-Admin@12345}"
FAILURES=0
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
STAMP="$(date +%s)-$RANDOM"
JAR_ADMIN="$TMP_DIR/admin.txt"
JAR_A="$TMP_DIR/a.txt"
JAR_B="$TMP_DIR/b.txt"
JAR_C="$TMP_DIR/c.txt"

pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; FAILURES=$((FAILURES + 1)); }
json_id() { sed -n 's/.*"id":\([0-9][0-9]*\).*/\1/p' <<< "$1" | head -1; }

command -v curl >/dev/null 2>&1 || { echo "curl is required." >&2; exit 2; }
echo "Testing $BASE_URL"

# 1. Admin login (default bootstrap account) and cookie flags.
login_headers="$TMP_DIR/login.headers"
admin_login=$(curl -s -D "$login_headers" -c "$JAR_ADMIN" -w '\n%{http_code}' -X POST "$BASE_URL/api/auth/login" \
  -H 'Content-Type: application/json' -d '{"email":"'"$ADMIN_EMAIL"'","password":"'"$ADMIN_PASSWORD"'"}' || true)
if [[ "$(echo "$admin_login" | tail -n1)" == "200" ]] && echo "$admin_login" | grep -q '"role":"admin"'; then pass "admin login -> 200 role admin"; else fail "admin login ($admin_login)"; fi
if grep -qi 'set-cookie:.*HttpOnly' "$login_headers" && grep -qi 'SameSite=Lax' "$login_headers"; then pass "session cookie is HttpOnly + SameSite=Lax"; else fail "cookie flags missing"; fi

# 2. Public registration cannot self-assign admin role.
reg_a=$(curl -s -c "$JAR_A" -w '\n%{http_code}' -X POST "$BASE_URL/api/auth/register" -H 'Content-Type: application/json' \
  -d '{"name":"Auth Test A","email":"authtest-a-'"$STAMP"'@campus.local","student_id":"authtest-a-'"$STAMP"'","password":"UserPass123!","role":"admin"}' || true)
if [[ "$(echo "$reg_a" | tail -n1)" == "201" ]] && echo "$reg_a" | grep -q '"role":"user"'; then pass "register normal user (admin role ignored)"; else fail "register normal user ($reg_a)"; fi
user_a_id=$(sed -n 's/.*"user":{"id":\([0-9][0-9]*\).*/\1/p' <<< "$reg_a" | head -1)

# 3. Duplicate email rejected; wrong password rejected; /me works with cookie.
dup=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/auth/register" -H 'Content-Type: application/json' \
  -d '{"name":"Dup","email":"authtest-a-'"$STAMP"'@campus.local","student_id":"dup-'"$STAMP"'","password":"UserPass123!"}' || true)
if [[ "$dup" == "409" ]]; then pass "duplicate email -> 409"; else fail "duplicate email expected 409, got $dup"; fi
wrong=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"authtest-a-'"$STAMP"'@campus.local","password":"wrong-password"}' || true)
if [[ "$wrong" == "401" ]]; then pass "wrong password -> 401"; else fail "wrong password expected 401, got $wrong"; fi
me=$(curl -s -b "$JAR_A" "$BASE_URL/api/auth/me" || true)
if echo "$me" | grep -q '"name":"Auth Test A"' && echo "$me" | grep -q '"role":"user"'; then pass "/api/auth/me returns the signed-in user"; else fail "/api/auth/me ($me)"; fi

# 4. User A reports an item with a contact phone.
today=$(date +%F)
created=$(curl -s -b "$JAR_A" -w '\n%{http_code}' -X POST "$BASE_URL/api/items" -H 'Content-Type: application/json' \
  -d '{"title":"Auth test wallet","description":"Synthetic wallet for the auth test","category":"Bags & Wallets","type":"LOST","location":"Library","contact_phone":"+20 100 222 3333","date_reported":"'"$today"'"}' || true)
code=$(echo "$created" | tail -n1); json=$(echo "$created" | sed '$d'); item_id=$(json_id "$json")
if [[ "$code" == "201" && -n "$item_id" ]] && echo "$json" | grep -q '"owner_name":"Auth Test A"' && echo "$json" | grep -q '"contact_phone":"+20 100 222 3333"'; then pass "signed-in user creates item with owner + phone"; else fail "create item ($created)"; fi

# 5. Another normal user cannot edit, change status, add/delete photos or delete A's item.
curl -s -c "$JAR_B" -o /dev/null -X POST "$BASE_URL/api/auth/register" -H 'Content-Type: application/json' \
  -d '{"name":"Auth Test B","email":"authtest-b-'"$STAMP"'@campus.local","student_id":"authtest-b-'"$STAMP"'","password":"UserPass123!"}' || true
user_b_id=$(curl -s -b "$JAR_B" "$BASE_URL/api/auth/me" | sed -n 's/.*"user":{"id":\([0-9][0-9]*\).*/\1/p')
for method_path in "PUT /api/items/$item_id" "PATCH /api/items/$item_id/status" "DELETE /api/items/$item_id"; do
  method=${method_path%% *}; path=${method_path#* }
  body='{"title":"Hijack","description":"Hijack","category":"Other","type":"LOST","location":"X","contact_phone":"+20 100 000 0000","date_reported":"'"$today"'","status":"RETURNED"}'
  [[ "$method" == "PATCH" ]] && body='{"status":"RETURNED"}'
  code=$(curl -s -b "$JAR_B" -o /dev/null -w '%{http_code}' -X "$method" "$BASE_URL$path" -H 'Content-Type: application/json' -d "$body" || true)
  if [[ "$code" == "403" ]]; then pass "user B cannot $method another user's item -> 403"; else fail "user B $method expected 403, got $code"; fi
done

# 6. Owner can edit and update status of their item.
status_code=$(curl -s -b "$JAR_A" -o /dev/null -w '%{http_code}' -X PATCH "$BASE_URL/api/items/$item_id/status" -H 'Content-Type: application/json' -d '{"status":"CLAIMED"}' || true)
edit=$(curl -s -b "$JAR_A" -w '\n%{http_code}' -X PUT "$BASE_URL/api/items/$item_id" -H 'Content-Type: application/json' \
  -d '{"title":"Auth test wallet (edited)","description":"Updated description","category":"Bags & Wallets","type":"LOST","location":"Library desk","contact_phone":"+20 100 444 5555","date_reported":"'"$today"'","status":"CLAIMED"}' || true)
if [[ "$status_code" == "200" ]] && [[ "$(echo "$edit" | tail -n1)" == "200" ]] && echo "$edit" | grep -q 'Auth test wallet (edited)' && echo "$edit" | grep -q '+20 100 444 5555'; then pass "owner edits item and status"; else fail "owner edit/status ($status_code / $edit)"; fi

# 7. Admin can list accounts (no password hashes) and create an admin account.
users=$(curl -s -b "$JAR_ADMIN" "$BASE_URL/api/admin/users" || true)
if echo "$users" | grep -q '"email"'; then pass "admin lists accounts"; else fail "admin list users ($users)"; fi
if ! echo "$users" | grep -q 'password_hash' && ! echo "$users" | grep -q 'passwordHash'; then pass "account list never exposes password hashes"; else fail "password hash leaked"; fi
created_admin=$(curl -s -b "$JAR_ADMIN" -c "$JAR_C" -w '\n%{http_code}' -X POST "$BASE_URL/api/admin/users" -H 'Content-Type: application/json' \
  -d '{"name":"Auth Test Admin C","email":"authtest-c-'"$STAMP"'@campus.local","student_id":"authtest-c-'"$STAMP"'","password":"AdminPass123!","role":"admin"}' || true)
user_c_id=$(sed -n 's/.*"user":{"id":\([0-9][0-9]*\).*/\1/p' <<< "$created_admin" | head -1)
if [[ "$(echo "$created_admin" | tail -n1)" == "201" ]] && echo "$created_admin" | grep -q '"role":"admin"'; then pass "admin creates an admin account -> 201"; else fail "admin create account ($created_admin)"; fi

# 8. Normal user is blocked from admin API; admin promotes B, B can access, then demotes B.
blocked=$(curl -s -b "$JAR_A" -o /dev/null -w '%{http_code}' "$BASE_URL/api/admin/users" || true)
if [[ "$blocked" == "403" ]]; then pass "normal user blocked from /api/admin/users -> 403"; else fail "normal user admin API expected 403, got $blocked"; fi
promote=$(curl -s -b "$JAR_ADMIN" -w '\n%{http_code}' -X PATCH "$BASE_URL/api/admin/users/$user_b_id/role" -H 'Content-Type: application/json' -d '{"role":"admin"}' || true)
b_admin=$(curl -s -b "$JAR_B" -o /dev/null -w '%{http_code}' "$BASE_URL/api/admin/users" || true)
demote=$(curl -s -b "$JAR_ADMIN" -o /dev/null -w '%{http_code}' -X PATCH "$BASE_URL/api/admin/users/$user_b_id/role" -H 'Content-Type: application/json' -d '{"role":"user"}' || true)
b_after=$(curl -s -b "$JAR_B" -o /dev/null -w '%{http_code}' "$BASE_URL/api/admin/users" || true)
if [[ "$(echo "$promote" | tail -n1)" == "200" && "$b_admin" == "200" && "$demote" == "200" && "$b_after" == "403" ]]; then pass "admin promotes/demotes B (access follows role)"; else fail "role change flow ($promote / $b_admin / $demote / $b_after)"; fi

# 8b. Password change: admin-only, old sessions revoked, old password fails, new works.
short_pw=$(curl -s -b "$JAR_ADMIN" -o /dev/null -w '%{http_code}' -X PATCH "$BASE_URL/api/admin/users/$user_b_id/password" -H 'Content-Type: application/json' -d '{"password":"short"}' || true)
if [[ "$short_pw" == "400" ]]; then pass "admin password change rejects <8 chars -> 400"; else fail "short password expected 400, got $short_pw"; fi
normal_pw=$(curl -s -b "$JAR_A" -o /dev/null -w '%{http_code}' -X PATCH "$BASE_URL/api/admin/users/$user_b_id/password" -H 'Content-Type: application/json' -d '{"password":"NewUserPass456!"}' || true)
if [[ "$normal_pw" == "403" ]]; then pass "normal user cannot change another account's password -> 403"; else fail "normal user password change expected 403, got $normal_pw"; fi
change_pw=$(curl -s -b "$JAR_ADMIN" -w '\n%{http_code}' -X PATCH "$BASE_URL/api/admin/users/$user_b_id/password" -H 'Content-Type: application/json' -d '{"password":"NewUserPass456!"}' || true)
if [[ "$(echo "$change_pw" | tail -n1)" == "200" ]]; then pass "admin changes user B password -> 200"; else fail "admin password change ($change_pw)"; fi
b_old_session=$(curl -s -b "$JAR_B" "$BASE_URL/api/auth/me" || true)
if echo "$b_old_session" | grep -q '"user":null'; then pass "password change revokes the account's old sessions"; else fail "old session after password change ($b_old_session)"; fi
b_old_pw_login=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"authtest-b-'"$STAMP"'@campus.local","password":"UserPass123!"}' || true)
b_new_pw_login=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"authtest-b-'"$STAMP"'@campus.local","password":"NewUserPass456!"}' || true)
if [[ "$b_old_pw_login" == "401" && "$b_new_pw_login" == "200" ]]; then pass "old password rejected (401), new password works (200)"; else fail "password login check ($b_old_pw_login/$b_new_pw_login)"; fi

# 9. Admin safety: cannot delete self or change own role.
admin_id=$(curl -s -b "$JAR_ADMIN" "$BASE_URL/api/auth/me" | sed -n 's/.*"user":{"id":\([0-9][0-9]*\).*/\1/p')
self_del=$(curl -s -b "$JAR_ADMIN" -o /dev/null -w '%{http_code}' -X DELETE "$BASE_URL/api/admin/users/$admin_id" || true)
self_role=$(curl -s -b "$JAR_ADMIN" -o /dev/null -w '%{http_code}' -X PATCH "$BASE_URL/api/admin/users/$admin_id/role" -H 'Content-Type: application/json' -d '{"role":"user"}' || true)
if [[ "$self_del" == "400" && "$self_role" == "400" ]]; then pass "admin cannot delete or demote self"; else fail "self protection ($self_del/$self_role)"; fi

# 10. Admin edits and deletes another user's item (with photo cleanup in local mode).
admin_edit=$(curl -s -b "$JAR_ADMIN" -w '\n%{http_code}' -X PUT "$BASE_URL/api/items/$item_id" -H 'Content-Type: application/json' \
  -d '{"title":"Admin edited wallet","description":"Edited by admin","category":"Bags & Wallets","type":"LOST","location":"Security desk","contact_phone":"+20 100 222 3333","date_reported":"'"$today"'","status":"OPEN"}' || true)
if [[ "$(echo "$admin_edit" | tail -n1)" == "200" ]] && echo "$admin_edit" | grep -q 'Admin edited wallet'; then pass "admin edits any item"; else fail "admin edit item ($admin_edit)"; fi

# Create a small PNG via base64, upload to A's item, then admin deletes item -> photo URL gone.
base64 -d > "$TMP_DIR/p.png" <<'PNG'
iVBORw0KGgoAAAANSUhEUgAAAGAAAABICAIAAACGBWc0AAAAyElEQVR4nO3aoRGDQBRF0YVJMamDCtDUlDqiUwG1pYLsFREgzrHf3XnyL8/jNfhtndwQqFlQECgIFAQKAgWBgkDhMT+fx2dcZHvv4wYsKAgUBAoCBYGCQEGgIFAQKAgUBAoCBYGCQEGgIFAQKAgUBAoCBYGCQEGgIFAQKAgUBAoCBYGCQP+9v2z3+EG5kAUFgYJAQaAgUBAoCBQECgIFgYJAQaAgUBAoCBQECgIFgYJAQaAgUBAoCBQECgIFgYJAQaAgUBBozH0BT+sF2lUz96oAAAAASUVORK5CYII=
PNG
photo_resp=$(curl -s -b "$JAR_A" -X POST "$BASE_URL/api/items/$item_id/photos" -F "photos=@$TMP_DIR/p.png" || true)
photo_url=$(printf '%s' "$photo_resp" | grep -o '"url":"[^"]*"' | head -1 | cut -d'"' -f4)
full_photo_url="$photo_url"; [[ "$photo_url" == /* ]] && full_photo_url="$BASE_URL$photo_url"
del=$(curl -s -b "$JAR_ADMIN" -o /dev/null -w '%{http_code}' -X DELETE "$BASE_URL/api/items/$item_id" || true)
after=$(curl -s -o /dev/null -w '%{http_code}' "$BASE_URL/api/items/$item_id" || true)
photo_after=$(curl -s -o /dev/null -w '%{http_code}' "$full_photo_url" || true)
if [[ "$del" == "200" && "$after" == "404" && "$photo_after" != "200" ]]; then pass "admin deletes user's item -> item 404, photo gone (HTTP $photo_after)"; else fail "admin delete item ($del/$after/$photo_after)"; fi

# 11. Admin deletes accounts; deleted user can no longer log in.
del_c=$(curl -s -b "$JAR_ADMIN" -o /dev/null -w '%{http_code}' -X DELETE "$BASE_URL/api/admin/users/$user_c_id" || true)
del_b=$(curl -s -b "$JAR_ADMIN" -o /dev/null -w '%{http_code}' -X DELETE "$BASE_URL/api/admin/users/$user_b_id" || true)
b_login=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"authtest-b-'"$STAMP"'@campus.local","password":"NewUserPass456!"}' || true)
if [[ "$del_c" == "200" && "$del_b" == "200" && "$b_login" == "401" ]]; then pass "admin deletes accounts; deleted user login -> 401"; else fail "delete accounts ($del_c/$del_b/$b_login)"; fi

# 12. Logout invalidates the session cookie.
curl -s -b "$JAR_A" -c "$JAR_A" -o /dev/null -X POST "$BASE_URL/api/auth/logout" || true
after_logout=$(curl -s -b "$JAR_A" "$BASE_URL/api/auth/me" || true)
if echo "$after_logout" | grep -q '"user":null'; then pass "logout clears the session"; else fail "logout ($after_logout)"; fi

echo
if [[ $FAILURES -eq 0 ]]; then echo "All auth checks passed."; else echo "$FAILURES auth check(s) failed."; fi
exit $FAILURES
