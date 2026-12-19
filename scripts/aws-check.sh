#!/usr/bin/env bash
# aws-check.sh - read-only AWS CLI evidence script for the CSE363 project.
#
# Runs at least 3 meaningful AWS CLI operations across services (EC2 + EBS + S3 + STS)
# and prints the current state of the deployed CSE363 environment. It never creates,
# changes or deletes anything, and stores no credentials: it uses whatever credentials
# the environment provides (LabRole on EC2, Learner Lab terminal / env elsewhere).
#
# Usage (on the EC2 instance or anywhere with lab credentials):
#   bash scripts/aws-check.sh | tee aws-check.txt
# Inputs (optional environment variables):
#   AWS_REGION  default us-east-1
#   PREFIX      project tag, default cse363
#   BUCKET      S3 bucket name; default <PREFIX>-photos-<account-id>
# Expected: tables for caller identity, VPC/subnets/routes/SG/IGW, EC2 instance,
#           EBS volume(s), EBS snapshot(s), S3 bucket versioning/public access/versions.
#
# The numbered sections below are the operations required by the project brief:
#   1. aws sts get-caller-identity                  (who are the credentials?)
#   2. aws ec2 describe-vpcs / subnets / routes / security-groups / internet-gateways
#   3. aws ec2 describe-instances                   (the cse363-server instance)
#   4. aws ec2 describe-volumes and describe-snapshots (EBS data volume + backup snapshot)
#   5. aws s3api get-bucket-versioning / get-public-access-block / list-object-versions
#      plus aws s3api head-bucket check             (S3 bucket protection + demo versions)

set -uo pipefail
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
export AWS_REGION="${AWS_REGION:-us-east-1}"
export AWS_DEFAULT_REGION="$AWS_REGION"
export AWS_PAGER=""
PREFIX="${PREFIX:-cse363}"
TAG="Name=tag:Project,Values=$PREFIX"

command -v aws >/dev/null 2>&1 || { echo "AWS CLI is not installed." >&2; exit 2; }

echo "CSE363 aws-check.sh - $(date -u +%FT%TZ) - region $AWS_REGION - project tag $PREFIX"
echo

echo "== 1. Caller identity (aws sts get-caller-identity)"
aws sts get-caller-identity --output table || { echo "No AWS credentials. Start the lab first." >&2; exit 3; }
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
BUCKET="${BUCKET:-$PREFIX-photos-$ACCOUNT}"
echo

echo "== 2. VPC, subnets and routing (aws ec2 describe-vpcs / describe-subnets / describe-route-tables)"
VPC_ID=$(aws ec2 describe-vpcs --filters "Name=tag:Project,Values=$PREFIX" --query 'Vpcs[0].VpcId' --output text)
aws ec2 describe-vpcs --filters "Name=tag:Project,Values=$PREFIX" \
  --query 'Vpcs[].{VpcId:VpcId,Name:Tags[?Key==`Name`]|[0].Value,Cidr:CidrBlock,State:State}' --output table
if [[ "$VPC_ID" != "None" && -n "$VPC_ID" ]]; then
  aws ec2 describe-subnets --filters "Name=vpc-id,Values=$VPC_ID" \
    --query 'Subnets[].{Name:Tags[?Key==`Name`]|[0].Value,SubnetId:SubnetId,Cidr:CidrBlock,AZ:AvailabilityZone,MapPublicIP:MapPublicIpOnLaunch}' --output table
  aws ec2 describe-internet-gateways --filters "Name=attachment.vpc-id,Values=$VPC_ID" \
    --query 'InternetGateways[].{IgwId:InternetGatewayId,State:Attachments[0].State}' --output table
  aws ec2 describe-route-tables --filters "Name=vpc-id,Values=$VPC_ID" \
    --query 'RouteTables[].{Name:Tags[?Key==`Name`]|[0].Value,RouteTableId:RouteTableId,Routes:Routes[].[DestinationCidrBlock,GatewayId]}' --output yaml
  aws ec2 describe-security-groups --filters "Name=vpc-id,Values=$VPC_ID" \
    --query 'SecurityGroups[].{Name:GroupName,GroupId:GroupId,Inbound:IpPermissions[].{Protocol:IpProtocol,FromPort:FromPort,ToPort:ToPort,Sources:IpRanges[].CidrIp}}' --output yaml
fi
echo

echo "== 3. EC2 instance (aws ec2 describe-instances)"
aws ec2 describe-instances --filters "$TAG" --output table \
  --query 'Reservations[].Instances[].{Name:Tags[?Key==`Name`]|[0].Value,InstanceId:InstanceId,Type:InstanceType,State:State.Name,AZ:Placement.AvailabilityZone,PublicIP:PublicIpAddress,PrivateIP:PrivateIpAddress,AMI:ImageId,Profile:IamInstanceProfile.Arn,Key:KeyName}'
echo "Status checks:"
INSTANCE_ID=$(aws ec2 describe-instances --filters "$TAG" "Name=instance-state-name,Values=pending,running,stopping,stopped" \
  --query 'Reservations[0].Instances[0].InstanceId' --output text)
if [[ "$INSTANCE_ID" == i-* ]]; then
  aws ec2 describe-instance-status --instance-ids "$INSTANCE_ID" --output table \
    --query 'InstanceStatuses[].{Instance:InstanceId,System:SystemStatus.Status,InstanceCheck:InstanceStatus.Status,EBS:AttachedEbsStatus.Status}' \
    || echo "(instance status not available yet - wait a few minutes after launch)"
fi
echo

echo "== 4. EBS data volume and snapshots (aws ec2 describe-volumes / describe-snapshots)"
if [[ "$INSTANCE_ID" == i-* ]]; then
  aws ec2 describe-volumes --filters "Name=attachment.instance-id,Values=$INSTANCE_ID" --output table \
    --query 'Volumes[].{Name:Tags[?Key==`Name`]|[0].Value,VolumeId:VolumeId,GiB:Size,Type:VolumeType,State:State,AZ:AvailabilityZone,Device:Attachments[0].Device,Encrypted:Encrypted}'
fi
aws ec2 describe-snapshots --owner-ids self --filters "$TAG" --output table \
  --query 'Snapshots[].{Name:Tags[?Key==`Name`]|[0].Value,SnapshotId:SnapshotId,Volume:VolumeId,State:State,Progress:Progress,Started:StartTime}' \
  || echo "(no project snapshots found or snapshots not readable)"
echo

echo "== 5. S3 bucket $BUCKET (aws s3api head-bucket / get-bucket-versioning / get-public-access-block / list-object-versions)"
if aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
  echo "-- bucket exists: $BUCKET"
  echo "-- versioning:"
  aws s3api get-bucket-versioning --bucket "$BUCKET" --output table
  echo "-- Block Public Access:"
  aws s3api get-public-access-block --bucket "$BUCKET" --output table \
    --query 'PublicAccessBlockConfiguration.{BlockPublicAcls:BlockPublicAcls,IgnorePublicAcls:IgnorePublicAcls,BlockPublicPolicy:BlockPublicPolicy,RestrictPublicBuckets:RestrictPublicBuckets}'
  echo "-- demo object versions (demo/version-demo.txt - should show 2 versions):"
  aws s3api list-object-versions --bucket "$BUCKET" --prefix demo/version-demo.txt \
    --query 'Versions[].{VersionId:VersionId,IsLatest:IsLatest,LastModified:LastModified,Size:Size}' --output table
  echo "-- all objects/versions (summary):"
  aws s3api list-object-versions --bucket "$BUCKET" \
    --query '{Versions:length(Versions||`[]`),DeleteMarkers:length(DeleteMarkers||`[]`)}' --output table
else
  echo "Bucket $BUCKET not found (set BUCKET=... or run scripts/aws-create-storage.sh)."
fi
echo

echo "Done (read-only). Saved output can be pasted into evidence/aws-final/aws-check.txt."
