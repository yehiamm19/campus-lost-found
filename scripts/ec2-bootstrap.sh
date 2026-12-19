#!/usr/bin/env bash
# EC2 bootstrap for the CSE363 project (Ubuntu 24.04 LTS primary, Amazon Linux 2023 fallback).
# Installs Docker Engine, the Docker Compose plugin, Buildx, Git and the AWS CLI v2, so the
# Compose stack can be built/run and aws-check.sh / the IAM denied test can run on the server.
#
# How to use (either way):
#   a) Passed as "User data" when launching the instance (runs once as root on first boot;
#      log: /var/log/cloud-init-output.log), or
#   b) After SSH-ing in:  sudo bash scripts/ec2-bootstrap.sh
# Expected result: "docker compose version", "docker buildx version" and "aws --version"
# all print a version, and the login user is in the docker group after reconnecting.
# No AWS credentials are stored here: on EC2 the SDK/CLI use LabInstanceProfile (LabRole).

set -euo pipefail

if [[ $EUID -ne 0 ]]; then echo "Run as root (sudo)." >&2; exit 1; fi

ARCH_HW=$(uname -m)
case "$ARCH_HW" in
  x86_64)  AWS_ARCH=x86_64 ;;
  aarch64) AWS_ARCH=aarch64 ;;
  *) echo "Unsupported architecture: $ARCH_HW" >&2; exit 1 ;;
esac

. /etc/os-release
OS_ID="${ID:-}"
OS_LIKE="${ID_LIKE:-}"

install_awscli() {
  if command -v aws >/dev/null 2>&1; then
    echo "[bootstrap] AWS CLI already installed: $(aws --version 2>&1)"
    return
  fi
  echo "[bootstrap] Installing AWS CLI v2"
  local tmp
  tmp=$(mktemp -d)
  curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-${AWS_ARCH}.zip" -o "$tmp/awscliv2.zip"
  unzip -q "$tmp/awscliv2.zip" -d "$tmp"
  "$tmp/aws/install"
  rm -rf "$tmp"
}

if [[ "$OS_ID" == "ubuntu" || "$OS_LIKE" == *debian* ]]; then
  echo "[bootstrap] Detected Ubuntu/Debian - installing Docker Engine, Compose, Buildx, Git, AWS CLI"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  apt-get install -y ca-certificates curl gnupg git unzip

  install -m 0755 -d /etc/apt/keyrings
  if [[ ! -f /etc/apt/keyrings/docker.gpg ]]; then
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
    chmod a+r /etc/apt/keyrings/docker.gpg
  fi
  ARCH_DPKG=$(dpkg --print-architecture)
  echo "deb [arch=${ARCH_DPKG} signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin docker-buildx-plugin

  systemctl enable --now docker
  # The default Ubuntu login user is "ubuntu"; add it (and ec2-user if present) to docker.
  for u in ubuntu ec2-user; do
    if id "$u" >/dev/null 2>&1; then usermod -aG docker "$u"; fi
  done
  install_awscli
elif [[ "$OS_ID" == "amzn" ]]; then
  echo "[bootstrap] Detected Amazon Linux - installing Docker and Git"
  dnf install -y docker git
  systemctl enable --now docker
  usermod -aG docker ec2-user
  install_awscli

  ARCH=$(uname -m)
  case "$ARCH" in
    x86_64)  BX_ARCH=amd64 ;;
    aarch64) BX_ARCH=arm64 ;;
    *) echo "Unsupported architecture: $ARCH" >&2; exit 1 ;;
  esac
  PLUGIN_DIR=/usr/local/lib/docker/cli-plugins
  mkdir -p "$PLUGIN_DIR"
  latest_tag() {
    curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/docker/$1/releases/latest" | sed 's#.*/tag/##'
  }
  COMPOSE_TAG=$(latest_tag compose)
  curl -fsSL "https://github.com/docker/compose/releases/download/${COMPOSE_TAG}/docker-compose-linux-${ARCH}" -o "$PLUGIN_DIR/docker-compose"
  chmod +x "$PLUGIN_DIR/docker-compose"
  BUILDX_TAG=$(latest_tag buildx)
  curl -fsSL "https://github.com/docker/buildx/releases/download/${BUILDX_TAG}/buildx-${BUILDX_TAG}.linux-${BX_ARCH}" -o "$PLUGIN_DIR/docker-buildx"
  chmod +x "$PLUGIN_DIR/docker-buildx"
else
  echo "Unsupported OS: ${PRETTY_NAME:-unknown}" >&2
  exit 1
fi

docker --version
docker compose version
docker buildx version
aws --version
echo "[bootstrap] Done. Reconnect SSH so the login user can run docker without sudo."
