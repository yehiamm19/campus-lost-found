#!/usr/bin/env bash
# CSE363 cloud project - creates the network + Ubuntu EC2 instance with the AWS CLI.
# Target: AWS Academy Learner Lab, region us-east-1 (only us-east-1 / us-west-2 are allowed).
#
# What it creates (matches the CSE363 deployment checklist):
#   VPC cse363-vpc (10.0.0.0/16)
#     public-subnet  (10.0.1.0/24, same AZ) -> route 0.0.0.0/0 to the Internet Gateway
#     private-subnet (10.0.2.0/24, same AZ) -> NO internet route, NO NAT Gateway
#   Internet Gateway cse363-igw attached to the VPC
#   Security group cse363-app-sg: TCP 80 from 0.0.0.0/0, TCP 22 from SSH_CIDR only,
#     NOTHING for the database port (5432)
#   New key pair cse363-key -> private key saved as ./cse363-key.pem (chmod 400, never committed)
#   EC2 cse363-server: Ubuntu 24.04 LTS x86_64, default type t3.small (t2.micro also allowed),
#     in public-subnet with auto-assign public IPv4, LabInstanceProfile (LabRole),
#     user data = scripts/ec2-bootstrap.sh (installs Docker + Compose + AWS CLI v2)
#
# Inputs (environment variables):
#   SSH_CIDR      source allowed to SSH (default: this machine's public IP /32, auto-detected;
#                 fallback 0.0.0.0/0 only if detection fails. scripts/restrict-ssh.sh updates it later)
#   AWS_REGION    default us-east-1
#   PREFIX        project tag / cleanup prefix, default cse363
#   INSTANCE_TYPE default t3.small (or t2.micro)
#   KEY_NAME      default cse363-key       KEY_FILE default ./cse363-key.pem
#   USER_DATA     default scripts/ec2-bootstrap.sh
# Output: resource IDs printed and saved to ./cse363-ids.env
# Safety: stops if a VPC named cse363-vpc already exists (no duplicates). Uses whatever
#         credentials the environment provides (Learner Lab terminal / CloudShell / env);
#         none are stored in this script.
# Cost:   VPC resources are free; the EC2 instance, its public IPv4 and its 8 GiB root
#         volume use Learner Lab credit while they run.

set -euo pipefail
# On Windows Git Bash, stop MSYS from rewriting arguments like /dev/sda1 into C:/Program Files/Git/dev/sda1.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'

export AWS_REGION="${AWS_REGION:-us-east-1}"
export AWS_DEFAULT_REGION="$AWS_REGION"
export AWS_PAGER=""
PREFIX="${PREFIX:-cse363}"
INSTANCE_TYPE="${INSTANCE_TYPE:-t3.small}"
if [[ -z "${SSH_CIDR:-}" ]]; then
  DETECTED_IP="$(curl -fsS --max-time 6 https://checkip.amazonaws.com 2>/dev/null | tr -d '[:space:]' || true)"
  if [[ "$DETECTED_IP" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
    SSH_CIDR="${DETECTED_IP}/32"
  else
    SSH_CIDR="0.0.0.0/0"
  fi
fi
VPC_NAME="${VPC_NAME:-cse363-vpc}"
PUB_SUBNET_NAME="${PUB_SUBNET_NAME:-public-subnet}"
PRIV_SUBNET_NAME="${PRIV_SUBNET_NAME:-private-subnet}"
IGW_NAME="${IGW_NAME:-cse363-igw}"
PUB_RT_NAME="${PUB_RT_NAME:-cse363-public-rt}"
PRIV_RT_NAME="${PRIV_RT_NAME:-cse363-private-rt}"
SG_NAME="${SG_NAME:-cse363-app-sg}"
INSTANCE_NAME="${INSTANCE_NAME:-cse363-server}"
KEY_NAME="${KEY_NAME:-cse363-key}"
KEY_FILE="${KEY_FILE:-./$KEY_NAME.pem}"
AZ="${AWS_REGION}a"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
USER_DATA="${USER_DATA:-$SCRIPT_DIR/ec2-bootstrap.sh}"
OUT="${OUT:-./cse363-ids.env}"

[[ -f "$USER_DATA" ]] || { echo "User data file $USER_DATA not found." >&2; exit 2; }
aws sts get-caller-identity >/dev/null || { echo "No AWS credentials. Start the lab first." >&2; exit 3; }

existing=$(aws ec2 describe-vpcs --filters "Name=tag:Name,Values=$VPC_NAME" --query 'Vpcs[0].VpcId' --output text)
if [[ "$existing" != "None" && -n "$existing" ]]; then
  echo "VPC $VPC_NAME already exists ($existing). Nothing created." >&2
  exit 4
fi

tag() { echo "ResourceType=$1,Tags=[{Key=Name,Value=$2},{Key=Project,Value=$PREFIX}]"; }

echo "[1/8] VPC $VPC_NAME (10.0.0.0/16)"
VPC_ID=$(aws ec2 create-vpc --cidr-block 10.0.0.0/16 --tag-specifications "$(tag vpc "$VPC_NAME")" \
  --query Vpc.VpcId --output text)
aws ec2 wait vpc-available --vpc-ids "$VPC_ID"
aws ec2 modify-vpc-attribute --vpc-id "$VPC_ID" --enable-dns-hostnames '{"Value":true}'

echo "[2/8] Subnets: $PUB_SUBNET_NAME (10.0.1.0/24) + $PRIV_SUBNET_NAME (10.0.2.0/24)"
PUB_SUBNET=$(aws ec2 create-subnet --vpc-id "$VPC_ID" --cidr-block 10.0.1.0/24 --availability-zone "$AZ" \
  --tag-specifications "$(tag subnet "$PUB_SUBNET_NAME")" --query Subnet.SubnetId --output text)
PRIV_SUBNET=$(aws ec2 create-subnet --vpc-id "$VPC_ID" --cidr-block 10.0.2.0/24 --availability-zone "$AZ" \
  --tag-specifications "$(tag subnet "$PRIV_SUBNET_NAME")" --query Subnet.SubnetId --output text)
aws ec2 modify-subnet-attribute --subnet-id "$PUB_SUBNET" --map-public-ip-on-launch
aws ec2 wait subnet-available --subnet-ids "$PUB_SUBNET" "$PRIV_SUBNET"

echo "[3/8] Internet Gateway $IGW_NAME"
IGW_ID=$(aws ec2 create-internet-gateway --tag-specifications "$(tag internet-gateway "$IGW_NAME")" \
  --query InternetGateway.InternetGatewayId --output text)
aws ec2 attach-internet-gateway --internet-gateway-id "$IGW_ID" --vpc-id "$VPC_ID"

echo "[4/8] Route tables (public -> IGW; private -> local only)"
PUB_RT=$(aws ec2 create-route-table --vpc-id "$VPC_ID" --tag-specifications "$(tag route-table "$PUB_RT_NAME")" \
  --query RouteTable.RouteTableId --output text)
aws ec2 create-route --route-table-id "$PUB_RT" --destination-cidr-block 0.0.0.0/0 --gateway-id "$IGW_ID" >/dev/null
aws ec2 associate-route-table --route-table-id "$PUB_RT" --subnet-id "$PUB_SUBNET" >/dev/null
PRIV_RT=$(aws ec2 create-route-table --vpc-id "$VPC_ID" --tag-specifications "$(tag route-table "$PRIV_RT_NAME")" \
  --query RouteTable.RouteTableId --output text)
aws ec2 associate-route-table --route-table-id "$PRIV_RT" --subnet-id "$PRIV_SUBNET" >/dev/null

echo "[5/8] Security group $SG_NAME (80 from 0.0.0.0/0, 22 from $SSH_CIDR, no 5432)"
SG_ID=$(aws ec2 create-security-group --group-name "$SG_NAME" \
  --description "CSE363 Lost and Found: HTTP public, SSH admin, no database port" \
  --vpc-id "$VPC_ID" --tag-specifications "$(tag security-group "$SG_NAME")" --query GroupId --output text)
aws ec2 authorize-security-group-ingress --group-id "$SG_ID" --ip-permissions \
  "IpProtocol=tcp,FromPort=80,ToPort=80,IpRanges=[{CidrIp=0.0.0.0/0,Description=Public website HTTP}]" \
  "IpProtocol=tcp,FromPort=22,ToPort=22,IpRanges=[{CidrIp=$SSH_CIDR,Description=SSH admin}]" >/dev/null

echo "[6/8] Key pair $KEY_NAME -> $KEY_FILE"
if [[ ! -f "$KEY_FILE" ]]; then
  if aws ec2 describe-key-pairs --key-names "$KEY_NAME" >/dev/null 2>&1; then
    echo "Key pair $KEY_NAME already exists in AWS but $KEY_FILE is missing." >&2
    echo "Set KEY_NAME=new-name or delete the old key pair first (aws ec2 delete-key-pair --key-name $KEY_NAME)." >&2
    exit 5
  fi
  ( umask 077; aws ec2 create-key-pair --key-name "$KEY_NAME" --key-type rsa \
      --query 'KeyMaterial' --output text > "$KEY_FILE" )
  chmod 400 "$KEY_FILE"
  echo "Saved private key to $KEY_FILE (keep it secret; it is git-ignored)."
else
  if ! aws ec2 describe-key-pairs --key-names "$KEY_NAME" >/dev/null 2>&1; then
    echo "Existing $KEY_FILE does not match an AWS key pair named $KEY_NAME." >&2
    exit 5
  fi
  echo "Reusing existing key pair $KEY_NAME and $KEY_FILE."
fi

echo "[7/8] Ubuntu 24.04 AMI lookup"
AMI_ID=$(aws ssm get-parameter --name /aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id \
  --query 'Parameter.Value' --output text 2>/dev/null || true)
if [[ -z "$AMI_ID" || "$AMI_ID" == "None" ]]; then
  AMI_ID=$(aws ec2 describe-images --owners 099720109477 \
    --filters "Name=name,Values=ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-*" "Name=state,Values=available" \
    --query 'sort_by(Images,&CreationDate)[-1].ImageId' --output text)
fi
[[ "$AMI_ID" == ami-* ]] || { echo "Could not find an Ubuntu 24.04 AMI in $AWS_REGION." >&2; exit 6; }
echo "AMI: $AMI_ID"

echo "[8/8] EC2 instance $INSTANCE_NAME ($INSTANCE_TYPE, $AZ, public-subnet)"
USER_DATA_URI="file://$USER_DATA"
if command -v cygpath >/dev/null 2>&1; then USER_DATA_URI="file://$(cygpath -m "$USER_DATA")"; fi
INSTANCE_ID=$(aws ec2 run-instances --image-id "$AMI_ID" --instance-type "$INSTANCE_TYPE" --key-name "$KEY_NAME" \
  --subnet-id "$PUB_SUBNET" --security-group-ids "$SG_ID" --associate-public-ip-address \
  --iam-instance-profile Name=LabInstanceProfile \
  --block-device-mappings 'DeviceName=/dev/sda1,Ebs={VolumeSize=8,VolumeType=gp3,DeleteOnTermination=true}' \
  --user-data "$USER_DATA_URI" --tag-specifications "$(tag instance "$INSTANCE_NAME")" \
  --query 'Instances[0].InstanceId' --output text)
aws ec2 wait instance-running --instance-ids "$INSTANCE_ID"
PUBLIC_IP=$(aws ec2 describe-instances --instance-ids "$INSTANCE_ID" \
  --query 'Reservations[0].Instances[0].PublicIpAddress' --output text)

cat > "$OUT" <<EOF
AWS_REGION=$AWS_REGION
AZ=$AZ
PREFIX=$PREFIX
VPC_ID=$VPC_ID
PUB_SUBNET=$PUB_SUBNET
PRIV_SUBNET=$PRIV_SUBNET
IGW_ID=$IGW_ID
PUB_RT=$PUB_RT
PRIV_RT=$PRIV_RT
SG_ID=$SG_ID
AMI_ID=$AMI_ID
INSTANCE_ID=$INSTANCE_ID
INSTANCE_TYPE=$INSTANCE_TYPE
PUBLIC_IP=$PUBLIC_IP
KEY_NAME=$KEY_NAME
KEY_FILE=$KEY_FILE
EOF
cat "$OUT"
echo "Done. Status checks take 2-4 more minutes: aws ec2 wait instance-status-ok --instance-ids $INSTANCE_ID"
echo "Next: copy your key if needed, then run scripts/aws-create-storage.sh ($INSTANCE_NAME in $AWS_REGION)."
