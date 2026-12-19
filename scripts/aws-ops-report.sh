#!/usr/bin/env bash
# Read-only operations report across EC2, EBS, S3 and CloudWatch (changes nothing).
#
# Inputs:   PREFIX (default cse363), AWS_REGION (default us-east-1)
# Usage:    bash scripts/aws-ops-report.sh | tee ops-report.txt
# Expected: one table per section. A section the lab role may not read prints
#           "NOT AVAILABLE" and the AWS error, and the report continues.

set -uo pipefail
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
export AWS_DEFAULT_REGION="${AWS_REGION:-us-east-1}" AWS_PAGER=""
PREFIX="${PREFIX:-cse363}"
TAG="Name=tag:Project,Values=$PREFIX"

ACCOUNT=$(aws sts get-caller-identity --query Account --output text) || { echo "No AWS credentials." >&2; exit 3; }
BUCKET="$PREFIX-photos-$ACCOUNT"
section() { echo; echo "== $1"; shift; "$@" 2>&1 || echo "NOT AVAILABLE (see the error above)"; }

echo "Operations report $(date -u +%FT%TZ), region $AWS_DEFAULT_REGION"

section "EC2 instance" aws ec2 describe-instances --filters "$TAG" --output table --query \
  'Reservations[].Instances[].{Id:InstanceId,State:State.Name,Type:InstanceType,PublicIP:PublicIpAddress,Launched:LaunchTime}'
ID=$(aws ec2 describe-instances --filters "$TAG" "Name=instance-state-name,Values=running,stopped" \
  --query 'Reservations[0].Instances[0].InstanceId' --output text)
section "EC2 status checks" aws ec2 describe-instance-status --instance-ids "$ID" --output table --query \
  'InstanceStatuses[].{System:SystemStatus.Status,Instance:InstanceStatus.Status,EBS:AttachedEbsStatus.Status}'
section "EBS volumes" aws ec2 describe-volumes --filters "Name=attachment.instance-id,Values=$ID" --output table --query \
  'Volumes[].{Id:VolumeId,GiB:Size,Type:VolumeType,State:State,AZ:AvailabilityZone,Device:Attachments[0].Device,Encrypted:Encrypted}'
section "EBS snapshots" aws ec2 describe-snapshots --owner-ids self --filters "$TAG" --output table --query \
  'Snapshots[].{Id:SnapshotId,Source:VolumeId,State:State,Progress:Progress,Started:StartTime}'
section "S3 versioning ($BUCKET)" aws s3api get-bucket-versioning --bucket "$BUCKET" --output table
section "S3 Block Public Access" aws s3api get-public-access-block --bucket "$BUCKET" --output table
section "S3 object versions" aws s3api list-object-versions --bucket "$BUCKET" --output table --query \
  'Versions[].{Key:Key,VersionId:VersionId,Latest:IsLatest,Bytes:Size,Modified:LastModified}'
section "CloudWatch CPU, last hour (5-minute averages, %)" aws cloudwatch get-metric-statistics \
  --namespace AWS/EC2 --metric-name CPUUtilization --dimensions "Name=InstanceId,Value=$ID" \
  --start-time "$(date -u -d '1 hour ago' +%FT%TZ)" --end-time "$(date -u +%FT%TZ)" --period 300 \
  --statistics Average Maximum --output table --query 'sort_by(Datapoints,&Timestamp)[].{Time:Timestamp,Avg:Average,Max:Maximum}'
