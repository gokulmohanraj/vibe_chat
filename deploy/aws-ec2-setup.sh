#!/usr/bin/env bash
set -euo pipefail

# Vibe Chat — One-command Ubuntu 24.04 AWS EC2 setup script
# Usage:
#   chmod +x deploy/aws-ec2-setup.sh
#   ./deploy/aws-ec2-setup.sh
# Optional free HTTPS (DuckDNS or custom domain pointed at EC2 public IP):
#   DOMAIN=myvibechat.duckdns.org EMAIL=you@example.com ./deploy/aws-ec2-setup.sh

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVER_NAME="${DOMAIN:-_}"

echo "==> [1/6] Adding 1 GB swap file (prevents OOM on t3.micro/t2.micro)"
if ! swapon --show | grep -q '/swapfile'; then
  sudo fallocate -l 1G /swapfile || sudo dd if=/dev/zero of=/swapfile bs=1M count=1024
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

echo "==> [2/6] Installing base packages, Nginx & Node.js 22 LTS"
sudo apt-get update -y
sudo apt-get install -y curl git nginx ca-certificates gnupg
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d'.' -f1 | tr -d 'v')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
echo "Node version: $(node -v)"

echo "==> [3/6] Installing PM2 & app dependencies"
sudo npm install -g pm2
cd "$REPO_DIR"
npm ci --omit=dev

echo "==> [4/6] Starting Vibe Chat under PM2"
pm2 startOrReload deploy/ecosystem.config.cjs --update-env
pm2 save
sudo env PATH="$PATH:/usr/bin" pm2 startup systemd -u "$USER" --hp "$HOME" >/dev/null || true

echo "==> [5/6] Configuring Nginx reverse proxy (WebSockets + 30 MB uploads)"
sed "s/__SERVER_NAME__/${SERVER_NAME}/g" deploy/nginx-vibechat.conf | sudo tee /etc/nginx/sites-available/vibe-chat >/dev/null
sudo ln -sf /etc/nginx/sites-available/vibe-chat /etc/nginx/sites-enabled/vibe-chat
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
sudo systemctl enable nginx

echo "==> [6/6] Optional HTTPS setup"
if [ -n "${DOMAIN:-}" ] && [ -n "${EMAIL:-}" ]; then
  sudo apt-get install -y certbot python3-certbot-nginx
  sudo certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" --redirect
  echo "HTTPS enabled at: https://${DOMAIN}"
else
  PUBLIC_IP="$(curl -fsS --max-time 3 http://169.254.169.254/latest/meta-data/public-ipv4 2>/dev/null || echo '<YOUR_EC2_PUBLIC_IP>')"
  echo "Live HTTP URL: http://${PUBLIC_IP}"
  echo "Tip: For voice notes, WebRTC calls & GPS, enable HTTPS with:"
  echo "  DOMAIN=yourname.duckdns.org EMAIL=you@example.com ./deploy/aws-ec2-setup.sh"
fi

echo "==> Health check:"
sleep 2
curl -fsS http://127.0.0.1:3000/api/health && echo ""
echo "Vibe Chat deployment complete!"
