#!/usr/bin/env bash
# Deletes ALL AWS resources of this project. Use it only AFTER the final demonstration.
#
# Usage:  bash aws-cleanup.sh            preview: lists what would be deleted, changes nothing
#         bash aws-cleanup.sh --delete   deletes it, after you type the project prefix to confirm
# Where:  AWS CloudShell (not on the EC2 instance, because the instance itself is deleted).
# WARNING: the database, snapshots and photos cannot be recovered afterwards.
# Only resources tagged Project=$PREFIX and the bucket $PREFIX-photos-<account> are touched.

set -euo pipefail
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
export AWS_DEFAULT_REGION="${AWS_REGION:-us-east-1}" AWS_PAGER=""
PREFIX="${PREFIX:-cse363}"
TAG="Name=tag:Project,Values=$PREFIX"
ids() { aws ec2 "$@" --output text | tr '\t' '\n' | grep -v '^None$' || true; }

ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
BUCKET="$PREFIX-photos-$ACCOUNT"
INSTANCES=$(ids describe-instances --filters "$TAG" "Name=instance-state-name,Values=pending,running,stopping,stopped" --query 'Reservations[].Instances[].InstanceId')
VOLUMES=$(ids describe-volumes --filters "$TAG" --query 'Volumes[].VolumeId')
SNAPSHOTS=$(ids describe-snapshots --owner-ids self --filters "$TAG" --query 'Snapshots[].SnapshotId')
VPC=$(ids describe-vpcs --filters "$TAG" --query 'Vpcs[].VpcId')
SGS=$(ids describe-security-groups --filters "$TAG" --query 'SecurityGroups[].GroupId')
SUBNETS=$(ids describe-subnets --filters "$TAG" --query 'Subnets[].SubnetId')
RTS=$(ids describe-route-tables --filters "$TAG" --query 'RouteTables[].RouteTableId')
IGWS=$(ids describe-internet-gateways --filters "$TAG" --query 'InternetGateways[].InternetGatewayId')
aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1 || BUCKET=""

echo "Resources of project '$PREFIX' in account $ACCOUNT:"
for name in INSTANCES VOLUMES SNAPSHOTS BUCKET SGS SUBNETS RTS IGWS VPC; do
  printf '  %-10s %s\n' "$name" "$(echo ${!name})"
done

if [[ "${1:-}" != "--delete" ]]; then echo "Preview only. Nothing was deleted."; exit 0; fi
read -r -p "This permanently deletes everything above. Type '$PREFIX' to continue: " answer
[[ "$answer" == "$PREFIX" ]] || { echo "Cancelled."; exit 1; }

if [[ -n "$INSTANCES" ]]; then
  aws ec2 terminate-instances --instance-ids $INSTANCES >/dev/null
  aws ec2 wait instance-terminated --instance-ids $INSTANCES
fi
for v in $VOLUMES; do aws ec2 delete-volume --volume-id "$v"; done
for s in $SNAPSHOTS; do aws ec2 delete-snapshot --snapshot-id "$s"; done
if [[ -n "$BUCKET" ]]; then
  # A versioned bucket must be emptied of every version and delete marker first.
  for kind in Versions DeleteMarkers; do
    aws s3api list-object-versions --bucket "$BUCKET" --query "$kind[].[Key,VersionId]" --output text |
      while read -r key version; do
        [[ -z "$key" || "$key" == "None" ]] || aws s3api delete-object --bucket "$BUCKET" --key "$key" --version-id "$version" >/dev/null
      done
  done
  aws s3api delete-bucket --bucket "$BUCKET"
fi
for g in $SGS; do aws ec2 delete-security-group --group-id "$g" >/dev/null; done
for s in $SUBNETS; do aws ec2 delete-subnet --subnet-id "$s"; done
for r in $RTS; do aws ec2 delete-route-table --route-table-id "$r"; done
for g in $IGWS; do aws ec2 detach-internet-gateway --internet-gateway-id "$g" --vpc-id "$VPC"; aws ec2 delete-internet-gateway --internet-gateway-id "$g"; done
for v in $VPC; do aws ec2 delete-vpc --vpc-id "$v"; done
echo "Cleanup finished. Run the preview again: every line should be empty."
