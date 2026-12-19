#!/usr/bin/env bash
# Run ON the EC2 instance, from the project folder: proves that an EBS snapshot can be restored.
#
#   1. snapshot the live data volume      2. create a NEW volume from the snapshot
#   3. attach + mount it at /mnt/restore  4. start a throw-away PostgreSQL on the restored files
#   5. compare its rows with the live DB  6. remove the test volume (the snapshot is kept as a backup)
#
# Usage:    bash scripts/ebs-backup-restore-test.sh
# Expected: the last lines print "RESTORE TEST: PASS" and the elapsed times.
# The live database keeps running and is never modified.

set -euo pipefail
export AWS_DEFAULT_REGION="${AWS_REGION:-us-east-1}" AWS_PAGER=""
PREFIX="${PREFIX:-cse363}"
MNT=/mnt/restore
RESTORED=""

TOKEN=$(curl -s -X PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 300')
meta() { curl -s -H "X-aws-ec2-metadata-token: $TOKEN" "http://169.254.169.254/latest/meta-data/$1"; }
INSTANCE_ID=$(meta instance-id); AZ=$(meta placement/availability-zone)

# Always remove the temporary container and volume, also when a step fails.
cleanup() {
  set +e
  docker rm -f restore-test >/dev/null 2>&1
  mountpoint -q "$MNT" && sudo umount "$MNT"
  if [[ "$RESTORED" == vol-* ]]; then
    aws ec2 detach-volume --volume-id "$RESTORED" >/dev/null 2>&1
    aws ec2 wait volume-available --volume-ids "$RESTORED"
    aws ec2 delete-volume --volume-id "$RESTORED" && echo "Removed temporary volume $RESTORED"
  fi
}
trap cleanup EXIT

DATA_VOL=$(aws ec2 describe-volumes --filters "Name=tag:Name,Values=$PREFIX-data" --query 'Volumes[0].VolumeId' --output text)
[[ "$DATA_VOL" == vol-* ]] || { echo "Volume $PREFIX-data not found." >&2; exit 2; }

# One checksum over every row, plus the row count.
QUERY="SELECT count(*) || ' rows, md5 ' || md5(string_agg(i::text, '|' ORDER BY id)) FROM items i;"
LIVE=$(docker compose exec -T db sh -c "psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -Atc \"CHECKPOINT\" -Atc \"$QUERY\"" | tail -1)
echo "Live database:     $LIVE"

T0=$(date +%s)
SNAP=$(aws ec2 create-snapshot --volume-id "$DATA_VOL" --description "Lost and Found database backup" \
  --tag-specifications "ResourceType=snapshot,Tags=[{Key=Name,Value=$PREFIX-data-backup},{Key=Project,Value=$PREFIX}]" \
  --query SnapshotId --output text)
echo "Snapshot $SNAP started from $DATA_VOL"
aws ec2 wait snapshot-completed --snapshot-ids "$SNAP"
T1=$(date +%s); echo "Snapshot completed in $((T1 - T0)) s"

RESTORED=$(aws ec2 create-volume --snapshot-id "$SNAP" --availability-zone "$AZ" --volume-type gp3 \
  --tag-specifications "ResourceType=volume,Tags=[{Key=Name,Value=$PREFIX-restore-test},{Key=Project,Value=$PREFIX}]" \
  --query VolumeId --output text)
aws ec2 wait volume-available --volume-ids "$RESTORED"
aws ec2 attach-volume --volume-id "$RESTORED" --instance-id "$INSTANCE_ID" --device /dev/sdg >/dev/null
echo "Restored to new volume $RESTORED"
LINK="/dev/disk/by-id/nvme-Amazon_Elastic_Block_Store_${RESTORED/-/}"
for _ in $(seq 1 30); do [[ -e "$LINK" ]] && break; sleep 2; done
sudo mkdir -p "$MNT"
sudo mount "$LINK" "$MNT"             # ext4 copy mounted by device link (no nouuid option needed)

# Same image as the live DB, no network, no published port.
docker run -d --name restore-test --network none -v "$MNT/postgres:/var/lib/postgresql/data" postgres:17-alpine >/dev/null
DB_USER=$(docker compose exec -T db printenv POSTGRES_USER)
DB_NAME=$(docker compose exec -T db printenv POSTGRES_DB)
for _ in $(seq 1 30); do docker exec restore-test pg_isready -q -U "$DB_USER" -d "$DB_NAME" && break; sleep 2; done
COPY=$(docker exec restore-test psql -U "$DB_USER" -d "$DB_NAME" -Atc "$QUERY")
T2=$(date +%s)
echo "Restored database: $COPY"
echo "Restore (new volume -> database answering) took $((T2 - T1)) s"

if [[ "$LIVE" == "$COPY" ]]; then echo "RESTORE TEST: PASS"; else echo "RESTORE TEST: FAIL"; exit 1; fi
