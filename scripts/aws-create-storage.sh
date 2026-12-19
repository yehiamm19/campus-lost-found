#!/usr/bin/env bash
# CSE363 cloud project - creates the persistent storage resources:
#
#   EBS: 5 GiB gp3 data volume in the SAME Availability Zone as cse363-server, attached as /dev/sdf
#        (the Ubuntu instance formats it ext4 and mounts it at /mnt/data using scripts/ec2-mount-ebs.sh)
#   S3:  unique bucket <prefix>-photos-<account-id> with Block Public Access ON and versioning ON.
#        A small demo object demo/version-demo.txt is uploaded twice with different content
#        so S3 Version History clearly shows two versions (CSE363 checklist step 4).
#
# Inputs:  PREFIX (default cse363), AWS_REGION (default us-east-1), SIZE_GB (default 5),
#          BUCKET (default <PREFIX>-photos-<account-id>), INSTANCE_NAME (default cse363-server)
# Output:  VOLUME_ID, S3_BUCKET lines.
# Safe to run twice: existing resources (found by name/tag) are reused, not duplicated.
# Cost:    about $0.40/month for the 5 GiB volume; S3 is billed per GB stored (cents for a demo).

set -euo pipefail
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
export AWS_REGION="${AWS_REGION:-us-east-1}"
export AWS_DEFAULT_REGION="$AWS_REGION"
export AWS_PAGER=""
PREFIX="${PREFIX:-cse363}"
SIZE_GB="${SIZE_GB:-5}"
INSTANCE_NAME="${INSTANCE_NAME:-cse363-server}"
VOLUME_NAME="${VOLUME_NAME:-$PREFIX-data}"

ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
read -r INSTANCE_ID AZ <<<"$(aws ec2 describe-instances \
  --filters "Name=tag:Name,Values=$INSTANCE_NAME" "Name=instance-state-name,Values=running,stopped" \
  --query 'Reservations[0].Instances[0].[InstanceId,Placement.AvailabilityZone]' --output text)"
[[ "$INSTANCE_ID" == i-* ]] || { echo "Instance $INSTANCE_NAME not found." >&2; exit 2; }

echo "[1/3] EBS data volume $VOLUME_NAME (${SIZE_GB} GiB gp3, $AZ)"
VOLUME_ID=$(aws ec2 describe-volumes --filters "Name=tag:Name,Values=$VOLUME_NAME" \
  --query 'Volumes[0].VolumeId' --output text)
if [[ "$VOLUME_ID" != vol-* ]]; then
  VOLUME_ID=$(aws ec2 create-volume --availability-zone "$AZ" --size "$SIZE_GB" --volume-type gp3 --encrypted \
    --tag-specifications "ResourceType=volume,Tags=[{Key=Name,Value=$VOLUME_NAME},{Key=Project,Value=$PREFIX}]" \
    --query VolumeId --output text)
  aws ec2 wait volume-available --volume-ids "$VOLUME_ID"
fi
STATE=$(aws ec2 describe-volumes --volume-ids "$VOLUME_ID" --query 'Volumes[0].State' --output text)
if [[ "$STATE" == "available" ]]; then
  aws ec2 attach-volume --volume-id "$VOLUME_ID" --instance-id "$INSTANCE_ID" --device /dev/sdf >/dev/null
  aws ec2 wait volume-in-use --volume-ids "$VOLUME_ID"
fi
echo "EBS attached: $VOLUME_ID -> $INSTANCE_ID ($AZ)"

echo "[2/3] S3 bucket (unique name, Block Public Access ON, versioning ON)"
BUCKET="${BUCKET:-$PREFIX-photos-$ACCOUNT}"
if ! aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
  # us-east-1 is the only Region where LocationConstraint must be left out.
  if [[ "$AWS_REGION" == "us-east-1" ]]; then
    aws s3api create-bucket --bucket "$BUCKET" >/dev/null
  else
    aws s3api create-bucket --bucket "$BUCKET" --create-bucket-configuration "LocationConstraint=$AWS_REGION" >/dev/null
  fi
fi
aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-versioning --bucket "$BUCKET" --versioning-configuration Status=Enabled

echo "[3/3] S3 versioning demo: upload demo/version-demo.txt twice (v1 then v2)"
DEMO_KEY="demo/version-demo.txt"
TMP=$(mktemp)
TMP_ARG="$TMP"
if command -v cygpath >/dev/null 2>&1; then TMP_ARG=$(cygpath -m "$TMP"); fi
printf 'CSE363 S3 versioning demo - first version - %s\n' "$(date -u +%FT%TZ)" > "$TMP"
aws s3 cp "$TMP_ARG" "s3://$BUCKET/$DEMO_KEY" >/dev/null
printf 'CSE363 S3 versioning demo - second version (edited) - %s\n' "$(date -u +%FT%TZ)" > "$TMP"
aws s3 cp "$TMP_ARG" "s3://$BUCKET/$DEMO_KEY" >/dev/null
rm -f "$TMP"
aws s3api list-object-versions --bucket "$BUCKET" --prefix "$DEMO_KEY" \
  --query 'Versions[].{VersionId:VersionId,IsLatest:IsLatest,Modified:LastModified,Size:Size}' --output table

echo "VOLUME_ID=$VOLUME_ID"
echo "S3_BUCKET=$BUCKET"
echo "S3_DEMO_KEY=$DEMO_KEY"
