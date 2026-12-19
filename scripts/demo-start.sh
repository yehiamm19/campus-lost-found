#!/usr/bin/env bash
# demo-start.sh - one command for the demo: ensure cse363-server is running,
# wait for it, find its CURRENT public IP, wait until the app answers, and (when the
# optional HTTPS extension is enabled) refresh the sslip.io hostname + certificate.
#
# Learner Lab stops EC2 when the 4-hour session ends and gives the instance a NEW
# public IP on the next start. This script removes the manual console steps:
#   1. finds the instance by tags (Project=cse363, Name=cse363-server)
#   2. starts it if it is stopped (no-op if already running)
#   3. waits for EC2 running + status checks ok
#   4. reads the new public IP
#   5. if HTTPS is configured on the instance, updates SITE_ADDRESS in its .env to
#      <new-ip-with-dashes>.sslip.io and reconciles the HTTPS compose stack via SSH
#      (best effort; requires the cse363 key and port 22 allowed for your current IP)
#   6. polls http://<IP>/api/health (core) and https://<host>/api/health (bonus)
#   7. prints READY URL(s)
#
# Usage (from the repo root on the laptop with Learner Lab credentials in env):
#   bash scripts/demo-start.sh
# Inputs (optional environment variables):
#   PREFIX         project tag, default cse363
#   INSTANCE_NAME  Name tag, default cse363-server
#   AWS_REGION     default us-east-1
#   APP_PORT       default 80
#   WAIT_SECONDS   max seconds to wait for the app health check, default 240
#   KEY_FILE       SSH key for the HTTPS address sync, default ~/.ssh/cse363-key.pem
# Expected: "READY  http://<NEW_PUBLIC_IP>" (and "READY  https://<ip-dashed>.sslip.io"
# when HTTPS is enabled).
# Error handling: exits non-zero if credentials are missing, instance not found,
# or the HTTP app does not become healthy in time.

set -euo pipefail
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
export AWS_REGION="${AWS_REGION:-us-east-1}"
export AWS_DEFAULT_REGION="$AWS_REGION"
export AWS_PAGER=""

PREFIX="${PREFIX:-cse363}"
INSTANCE_NAME="${INSTANCE_NAME:-cse363-server}"
APP_PORT="${APP_PORT:-80}"
WAIT_SECONDS="${WAIT_SECONDS:-240}"
KEY_FILE="${KEY_FILE:-$HOME/.ssh/cse363-key.pem}"

command -v aws >/dev/null 2>&1 || { echo "AWS CLI is not installed." >&2; exit 2; }
command -v curl >/dev/null 2>&1 || { echo "curl is not installed." >&2; exit 2; }
aws sts get-caller-identity >/dev/null 2>&1 || {
  echo "No AWS credentials in this shell." >&2
  echo "In Learner Lab: click 'AWS Details' -> 'AWS CLI' and export the temporary credentials," >&2
  echo "or run this script from a terminal that already has them (CloudShell)." >&2
  exit 3
}

INSTANCE_ID="$(aws ec2 describe-instances \
  --filters "Name=tag:Project,Values=$PREFIX" "Name=tag:Name,Values=$INSTANCE_NAME" \
            "Name=instance-state-name,Values=pending,running,stopping,stopped" \
  --query 'Reservations[].Instances[].InstanceId' --output text | awk '{print $1}')"
if [[ -z "$INSTANCE_ID" || "$INSTANCE_ID" == "None" ]]; then
  echo "Instance $INSTANCE_NAME (Project=$PREFIX) not found in $AWS_REGION." >&2
  echo "If the lab was reset, rebuild it first: bash scripts/aws-create-infra.sh" >&2
  exit 4
fi
echo "Instance: $INSTANCE_NAME ($INSTANCE_ID)"

STATE="$(aws ec2 describe-instances --instance-ids "$INSTANCE_ID" \
  --query 'Reservations[0].Instances[0].State.Name' --output text)"
echo "Current state: $STATE"

if [[ "$STATE" == "stopping" || "$STATE" == "stopped" ]]; then
  if [[ "$STATE" == "stopping" ]]; then
    echo "Waiting for the previous stop to finish..."
    aws ec2 wait instance-stopped --instance-ids "$INSTANCE_ID"
  fi
  echo "Starting the instance (Docker, containers and /mnt/data mount start automatically)..."
  aws ec2 start-instances --instance-ids "$INSTANCE_ID" --output text --query 'StartingInstances[0].CurrentState.Name' >/dev/null
  aws ec2 wait instance-running --instance-ids "$INSTANCE_ID"
else
  echo "Instance is already running; reusing it."
  aws ec2 wait instance-running --instance-ids "$INSTANCE_ID"
fi

echo "Waiting for EC2 status checks (system + instance)..."
aws ec2 wait instance-status-ok --instance-ids "$INSTANCE_ID"

read -r PUBLIC_IP PRIVATE_IP AZ < <(aws ec2 describe-instances --instance-ids "$INSTANCE_ID" \
  --query 'Reservations[0].Instances[0].[PublicIpAddress,PrivateIpAddress,Placement.AvailabilityZone]' \
  --output text)
if [[ -z "${PUBLIC_IP:-}" || "$PUBLIC_IP" == "None" ]]; then
  echo "Instance has no public IP (check public-subnet auto-assign public IPv4)." >&2
  exit 5
fi

URL="http://${PUBLIC_IP}"
if [[ "$APP_PORT" != "80" ]]; then
  URL="http://${PUBLIC_IP}:${APP_PORT}"
fi
HEALTH_URL="${URL}/api/health"

SSLIP_HOST="${PUBLIC_IP//./-}.sslip.io"
HTTPS_URL="https://${SSLIP_HOST}"
HTTPS_HEALTH_URL="${HTTPS_URL}/api/health"
HTTPS_STATE="unknown"

echo "Instance details: public $PUBLIC_IP | private $PRIVATE_IP | AZ $AZ"

# Best-effort HTTPS address sync over SSH (if the optional Caddy stack is enabled).
if command -v ssh >/dev/null 2>&1 && [[ -f "$KEY_FILE" ]]; then
  if SYNC_OUT="$(ssh -i "$KEY_FILE" -o BatchMode=yes -o StrictHostKeyChecking=no \
      -o UserKnownHostsFile=/dev/null -o ConnectTimeout=8 -o LogLevel=ERROR \
      "ubuntu@$PUBLIC_IP" "bash /home/ubuntu/campus-lost-found/scripts/ec2-sync-https-address.sh '$SSLIP_HOST'" 2>/dev/null)"; then
    echo "HTTPS: $SYNC_OUT"
    case "$SYNC_OUT" in
      HTTPS_NOT_CONFIGURED*) HTTPS_STATE="not_configured" ;;
      HTTPS_SITE_OK*|HTTPS_SITE_UPDATED*) HTTPS_STATE="configured" ;;
    esac
  else
    echo "HTTPS: SSH address sync skipped (key missing, SSH blocked for this network, or HTTPS not configured)."
    echo "       If your internet IP changed, run 'bash scripts/restrict-ssh.sh' and rerun this script."
  fi
fi

echo "Waiting up to ${WAIT_SECONDS}s for $HEALTH_URL ..."
DEADLINE=$(( $(date +%s) + WAIT_SECONDS ))
BODY=""
until BODY="$(curl -fsS --connect-timeout 4 --max-time 6 "$HEALTH_URL" 2>/dev/null)" && [[ "$BODY" == *'"status":"ok"'* ]]; do
  if (( $(date +%s) >= DEADLINE )); then
    echo "App did not become healthy within ${WAIT_SECONDS}s." >&2
    echo "Check via SSH: ssh -i <key.pem> ubuntu@$PUBLIC_IP 'cd /home/ubuntu/campus-lost-found && docker compose ps && docker compose logs --tail 40 app'" >&2
    exit 6
  fi
  sleep 5
done

HTTPS_OK=0
HTTPS_BODY=""
if [[ "$HTTPS_STATE" != "not_configured" ]]; then
  echo "Checking optional HTTPS at $HTTPS_HEALTH_URL (Let's Encrypt via Caddy; up to 75s)..."
  HTTPS_DEADLINE=$(( $(date +%s) + 75 ))
  while (( $(date +%s) < HTTPS_DEADLINE )); do
    if HTTPS_BODY="$(curl -fsS --connect-timeout 5 --max-time 8 "$HTTPS_HEALTH_URL" 2>/dev/null)" && [[ "$HTTPS_BODY" == *'"status":"ok"'* ]]; then
      HTTPS_OK=1
      break
    fi
    sleep 4
  done
fi

echo
echo "================================================================"
if [[ "$HTTPS_OK" == "1" ]]; then
  echo "READY  $HTTPS_URL"
  echo "Also   $URL  (HTTP stays available on port 80)"
  echo "Health: $HTTPS_BODY"
else
  echo "READY  $URL"
  echo "Health: $BODY"
  if [[ "$HTTPS_STATE" == "configured" || "$HTTPS_STATE" == "unknown" ]]; then
    echo "HTTPS not confirmed yet. If the IP changed and SSH was blocked, run:"
    echo "  bash scripts/restrict-ssh.sh && bash scripts/demo-start.sh"
  fi
fi
echo "================================================================"
echo "Use this NEW URL in the browser and in your demo notes."
echo "SSH: ssh -i $KEY_FILE ubuntu@$PUBLIC_IP"
echo "If your own internet IP changed, update port 22 first: bash scripts/restrict-ssh.sh"
