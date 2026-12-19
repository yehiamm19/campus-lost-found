#!/usr/bin/env bash
# ec2-sync-https-address.sh - runs ON EC2 (called by scripts/demo-start.sh over SSH).
#
# Learner Lab gives the instance a new public IP after every stop/start. When the
# optional HTTPS stack is enabled (SITE_ADDRESS in .env, extras/https/compose.https.yaml),
# its Caddy certificate is tied to the old sslip.io host. This helper rewrites
# SITE_ADDRESS to the new host and reconciles the HTTPS compose stack so Caddy obtains
# a fresh Let's Encrypt certificate automatically.
#
# Usage: bash scripts/ec2-sync-https-address.sh <new-sslip-host>
# Output: HTTPS_NOT_CONFIGURED | HTTPS_SITE_OK <host> | HTTPS_SITE_UPDATED <old> -> <new>
# Safe: changes only SITE_ADDRESS in .env; leaves port 80 app and database untouched.

set -euo pipefail
NEW_HOST="${1:?usage: ec2-sync-https-address.sh <new-sslip-host>}"
cd "$(dirname "$0")/.."

if [[ ! -f .env ]] || ! grep -q '^SITE_ADDRESS=' .env; then
  echo "HTTPS_NOT_CONFIGURED"
  exit 0
fi

CUR="$(grep '^SITE_ADDRESS=' .env | head -1 | cut -d= -f2-)"
if [[ "$CUR" == "$NEW_HOST" ]]; then
  # Make sure caddy is up even if it was stopped (idempotent; no recreate if unchanged).
  docker compose -f compose.yaml -f extras/https/compose.https.yaml up -d >/dev/null
  echo "HTTPS_SITE_OK $CUR"
  exit 0
fi

sed -i "s|^SITE_ADDRESS=.*|SITE_ADDRESS=$NEW_HOST|" .env
docker compose -f compose.yaml -f extras/https/compose.https.yaml up -d >/dev/null
echo "HTTPS_SITE_UPDATED $CUR -> $NEW_HOST"
