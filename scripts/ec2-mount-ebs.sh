#!/usr/bin/env bash
# Run ON the EC2 instance: formats (only if blank) the EBS data volume as ext4 and
# mounts it at /mnt/data (CSE363 checklist), then creates /mnt/data/postgres for PostgreSQL.
#
# Usage:    sudo bash scripts/ec2-mount-ebs.sh vol-0123456789abcdef0
# Expected: "df -hT /mnt/data" shows a ~5 GB ext4 filesystem; /mnt/data/postgres exists.
# Safety:   a volume that already contains a filesystem is NEVER formatted.
#           The mount is added to /etc/fstab by UUID and Docker waits for it at boot.

set -euo pipefail
VOLUME_ID="${1:?Usage: sudo bash ec2-mount-ebs.sh <volume-id>}"
MOUNT="${MOUNT:-/mnt/data}"
[[ $EUID -eq 0 ]] || { echo "Run with sudo." >&2; exit 1; }

# Nitro instances (t3/t2 modern) expose the volume under by-id with the volume ID;
# older Xen instances keep /dev/xvdf. Find the right block device safely.
LINK="/dev/disk/by-id/nvme-Amazon_Elastic_Block_Store_${VOLUME_ID/-/}"
for _ in $(seq 1 20); do [[ -e "$LINK" ]] && break; sleep 2; done
if [[ -e "$LINK" ]]; then
  DEVICE=$(readlink -f "$LINK")
elif [[ -b /dev/xvdf ]]; then
  DEVICE=/dev/xvdf
elif [[ -b /dev/sdf ]]; then
  DEVICE=/dev/sdf
else
  echo "Volume $VOLUME_ID is not attached to this instance (no block device found)." >&2
  exit 2
fi

CURRENT_FS=$(lsblk -no FSTYPE "$DEVICE" | tr -d '[:space:]' || true)
if [[ -z "$CURRENT_FS" ]]; then
  echo "Blank volume: creating an ext4 filesystem on $DEVICE"
  mkfs.ext4 -q -L cse363-data "$DEVICE"
  FS=ext4
else
  echo "$DEVICE already has a filesystem ($CURRENT_FS): keeping it"
  FS="$CURRENT_FS"
fi

UUID=$(blkid -s UUID -o value "$DEVICE")
mkdir -p "$MOUNT"
# Mount by UUID (device names can change). "nofail": the server still boots if the volume is missing.
grep -q "$UUID" /etc/fstab || echo "UUID=$UUID $MOUNT $FS defaults,nofail 0 2" >> /etc/fstab
systemctl daemon-reload
mountpoint -q "$MOUNT" || mount "$MOUNT"
mkdir -p "$MOUNT/postgres"

# Docker must not start before /mnt/data is mounted. Otherwise PostgreSQL would find an empty
# folder on the root disk and silently create a new, empty database there.
mkdir -p /etc/systemd/system/docker.service.d
printf '[Unit]\nRequiresMountsFor=%s\n' "$MOUNT" > /etc/systemd/system/docker.service.d/data-volume.conf
systemctl daemon-reload

echo "Mounted $DEVICE ($FS) at $MOUNT (UUID=$UUID)"
df -hT "$MOUNT"
grep "$UUID" /etc/fstab
