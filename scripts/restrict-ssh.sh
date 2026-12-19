#!/usr/bin/env bash
# restrict-ssh.sh - restrict SSH (TCP 22) on the project security group to one /32.
#
# CSE363 R1 asks to restrict administrative access to authorized sources. This script
# replaces the port-22 ingress rule with the caller's current public IP /32 (or an
# explicit CIDR passed as the first argument). It never touches port 80 and never
# opens the database port.
#
# Usage:
#   bash scripts/restrict-ssh.sh                  # auto-detect this machine's public IP
#   bash scripts/restrict-ssh.sh 1.2.3.4/32       # explicit CIDR (must end in /32)
# Inputs (optional environment variables):
#   SG_NAME   security group name, default cse363-app-sg
#   PREFIX    project tag, default cse363
#   AWS_REGION default us-east-1
# Expected: "SSH now allowed only from <CIDR>/32" and the final ip-permissions output.
# Requires AWS CLI credentials (Learner Lab temporary credentials or EC2 LabRole).
# Safe error handling: exits on the first error; removes the old 22 rule only after the
# new CIDR has been validated, so a typo cannot leave SSH open or remove access blindly.

set -euo pipefail
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
export AWS_REGION="${AWS_REGION:-us-east-1}"
export AWS_DEFAULT_REGION="$AWS_REGION"
export AWS_PAGER=""

SG_NAME="${SG_NAME:-cse363-app-sg}"
PREFIX="${PREFIX:-cse363}"

command -v aws >/dev/null 2>&1 || { echo "AWS CLI is not installed." >&2; exit 2; }
aws sts get-caller-identity >/dev/null 2>&1 || { echo "No AWS credentials. Start the lab first." >&2; exit 3; }

if [[ $# -ge 1 && -n "${1:-}" ]]; then
  MY_IP="${1%/32}"
else
  MY_IP="$(curl -fsS --max-time 8 https://checkip.amazonaws.com | tr -d '[:space:]')"
fi
if [[ ! "$MY_IP" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
  echo "Could not determine a valid IPv4 address (got: '$MY_IP'). Pass it explicitly: $0 1.2.3.4/32" >&2
  exit 4
fi
NEW_CIDR="${MY_IP}/32"

SG_ID="$(aws ec2 describe-security-groups \
  --filters "Name=group-name,Values=$SG_NAME" "Name=tag:Project,Values=$PREFIX" \
  --query 'SecurityGroups[0].GroupId' --output text)"
if [[ -z "$SG_ID" || "$SG_ID" == "None" ]]; then
  echo "Security group $SG_NAME (Project=$PREFIX) not found." >&2
  exit 5
fi
echo "Security group: $SG_NAME ($SG_ID) - restricting SSH 22 to $NEW_CIDR"

# Add the new rule first (idempotent if it already exists), then remove old port-22 rules.
aws ec2 authorize-security-group-ingress --group-id "$SG_ID" \
  --ip-permissions "IpProtocol=tcp,FromPort=22,ToPort=22,IpRanges=[{CidrIp=$NEW_CIDR,Description=SSH admin (restricted)}]" \
  >/dev/null 2>&1 || true

mapfile -t OLD_CIDRS < <(aws ec2 describe-security-groups --group-ids "$SG_ID" \
  --query 'SecurityGroups[0].IpPermissions[?FromPort==`22`].IpRanges[].CidrIp' --output text \
  | tr '\t' '\n' | grep -v -x "$NEW_CIDR" || true)
for cidr in "${OLD_CIDRS[@]}"; do
  [[ -z "$cidr" ]] && continue
  if [[ "$cidr" == "$NEW_CIDR" ]]; then continue; fi
  echo "Removing old SSH rule from $cidr"
  aws ec2 revoke-security-group-ingress --group-id "$SG_ID" --protocol tcp --port 22 --cidr "$cidr" >/dev/null
done

echo
echo "SSH now allowed only from $NEW_CIDR. Current ingress rules:"
aws ec2 describe-security-groups --group-ids "$SG_ID" \
  --query 'SecurityGroups[0].IpPermissions[].[IpProtocol,FromPort,ToPort,IpRanges[].CidrIp]' \
  --output table
