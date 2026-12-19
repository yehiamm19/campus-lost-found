#!/usr/bin/env bash
# Read-only AWS CLI checks for the Milestone B EC2/VPC checkpoint.
# It only DESCRIBES resources: it never creates, changes or deletes anything.
#
# Input:   $1 = VPC Name tag (default: cse363-vpc); region from $AWS_REGION (default us-east-1)
# Where:   run it on the EC2 instance (credentials come from LabInstanceProfile / LabRole)
#          or on a laptop with the temporary Learner Lab credentials from "AWS Details".
#          Never paste credentials into this file or commit them.
# Expected: the VPC cse363-vpc, subnets public-subnet (10.0.1.0/24, auto public IP) and
#           private-subnet (10.0.2.0/24), the route tables (public has 0.0.0.0/0 -> igw-...,
#           private has only "local"), the security group rules (80 open, 22 SSH, no 5432)
#           and the Ubuntu cse363-server instance in us-east-1a.

set -euo pipefail
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'

VPC_NAME="${1:-cse363-vpc}"
export AWS_REGION="${AWS_REGION:-us-east-1}"
export AWS_PAGER=""

command -v aws >/dev/null 2>&1 || { echo "AWS CLI is not installed." >&2; exit 2; }

echo "== Caller identity (who am I?)"
aws sts get-caller-identity --query '{Account:Account,Arn:Arn}' --output table \
  || { echo "No valid AWS credentials. Is the Learner Lab session started?" >&2; exit 3; }

VPC_ID=$(aws ec2 describe-vpcs --filters "Name=tag:Name,Values=$VPC_NAME" --query 'Vpcs[0].VpcId' --output text)
if [[ "$VPC_ID" == "None" || -z "$VPC_ID" ]]; then
  echo "No VPC tagged Name=$VPC_NAME in $AWS_REGION." >&2; exit 4
fi

echo "== VPC"
aws ec2 describe-vpcs --vpc-ids "$VPC_ID" --query 'Vpcs[].{VpcId:VpcId,Cidr:CidrBlock,Name:Tags[?Key==`Name`]|[0].Value}' --output table

echo "== Subnets"
aws ec2 describe-subnets --filters "Name=vpc-id,Values=$VPC_ID" \
  --query 'Subnets[].{Name:Tags[?Key==`Name`]|[0].Value,SubnetId:SubnetId,Cidr:CidrBlock,AZ:AvailabilityZone,AutoPublicIP:MapPublicIpOnLaunch}' --output table

echo "== Internet Gateway"
aws ec2 describe-internet-gateways --filters "Name=attachment.vpc-id,Values=$VPC_ID" \
  --query 'InternetGateways[].{IgwId:InternetGatewayId,State:Attachments[0].State}' --output table

echo "== Route tables (routes and associated subnets)"
aws ec2 describe-route-tables --filters "Name=vpc-id,Values=$VPC_ID" \
  --query 'RouteTables[].{Name:Tags[?Key==`Name`]|[0].Value,RouteTableId:RouteTableId,Subnets:Associations[].SubnetId,Routes:Routes[].[DestinationCidrBlock,GatewayId]}' --output yaml

echo "== Security groups and inbound rules"
aws ec2 describe-security-groups --filters "Name=vpc-id,Values=$VPC_ID" \
  --query 'SecurityGroups[].{Group:GroupName,GroupId:GroupId,Inbound:IpPermissions[].{Protocol:IpProtocol,FromPort:FromPort,ToPort:ToPort,Sources:IpRanges[].CidrIp}}' --output yaml

echo "== EC2 instances in this VPC"
aws ec2 describe-instances --filters "Name=vpc-id,Values=$VPC_ID" \
  --query 'Reservations[].Instances[].{Id:InstanceId,State:State.Name,Type:InstanceType,AZ:Placement.AvailabilityZone,Subnet:SubnetId,PublicIP:PublicIpAddress,PrivateIP:PrivateIpAddress,Profile:IamInstanceProfile.Arn}' --output table

echo "Done (read-only)."
