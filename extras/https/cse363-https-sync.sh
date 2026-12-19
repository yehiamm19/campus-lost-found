#!/usr/bin/env bash
# Runs on EC2 at boot from systemd (cse363-https-sync.service).
# Reads the current public IPv4 from the instance metadata service, turns it into the
# matching sslip.io hostname and refreshes SITE_ADDRESS plus the Caddy certificate, so
# both the HTTP URL and the HTTPS URL work without running anything by hand.

set -uo pipefail

APP_DIR="/home/ubuntu/campus-lost-found"

TOKEN=$(curl -fsS --max-time 3 -X PUT http://169.254.169.254/latest/api/token \
  -H 'X-aws-ec2-metadata-token-ttl-seconds: 300' 2>/dev/null || true)
IP=""
if [ -n "${TOKEN:-}" ]; then
  IP=$(curl -fsS --max-time 3 -H "X-aws-ec2-metadata-token: $TOKEN" \
    http://169.254.169.254/latest/meta-data/public-ipv4 2>/dev/null || true)
fi
if [ -z "$IP" ]; then
  IP=$(curl -fsS --max-time 3 http://169.254.169.254/latest/meta-data/public-ipv4 2>/dev/null || true)
fi

if [ -z "$IP" ]; then
  echo "cse363-https-sync: no public IPv4 from IMDS yet"
  exit 0
fi

HOST="${IP//./-}.sslip.io"
if [ ! -d "$APP_DIR" ]; then
  echo "cse363-https-sync: app folder missing at $APP_DIR"
  exit 0
fi

cd "$APP_DIR" || exit 0
echo "cse363-https-sync: public IP $IP -> $HOST"
exec bash scripts/ec2-sync-https-address.sh "$HOST"
