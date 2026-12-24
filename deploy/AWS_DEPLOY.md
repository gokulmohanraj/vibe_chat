# Deploying Vibe Chat on AWS Free Tier (Public Testing)

Because **Vibe Chat** uses **Node.js 22 (`node:sqlite`)**, persistent local file uploads (`uploads/`), and stateful **Socket.IO WebSockets**, the simplest and lowest-cost AWS option is a single **Amazon EC2** instance (Ubuntu 24.04 LTS) with **PM2** and **Nginx**.

> **Important (2026 AWS Free Tier):** New AWS accounts receive **$100 in sign-up credits** (plus up to **$100 more** from starter tasks) on the **Free plan** (6 months or until credits run out — no surprise charges unless you upgrade). Eligible low-cost EC2 sizes include **`t3.micro`**, **`t3.small`**, **`t4g.micro`**, and **`t4g.small`** (older accounts may use `t2.micro`).

---

## Step 1: Launch a Free-Tier EC2 Instance

1. Sign in to the **AWS Console** and select **Asia Pacific (Mumbai) `ap-south-1`** for lowest latency in India.
2. Go to **EC2 → Launch instance**:
   - **Name:** `vibe-chat-test`
   - **OS / AMI:** **Ubuntu Server 24.04 LTS (HVM)**, 64-bit (x86)
   - **Instance type:** **`t3.micro`** (Free tier eligible — 1 GB RAM, enough for ~10–30 concurrent test users with our 1 GB swap)
   - **Key pair:** Create a new `.pem` key pair (e.g., `vibe-chat-key.pem`) — or leave SSH closed later and use **EC2 Instance Connect** from the browser!
   - **Network settings (Security Group) — Inbound rules:**
     - `SSH (22)` → **My IP** (safer than `0.0.0.0/0`)
     - `HTTP (80)` → **Anywhere (`0.0.0.0/0`)**
     - `HTTPS (443)` → **Anywhere (`0.0.0.0/0`)**
   - **Storage:** `20 GB` gp3 (default / well within Free Tier limits)
3. Click **Launch instance**.

> **Keep costs minimal:** Do **not** create a NAT Gateway (~$32.85/mo) or leave unattached Elastic IPs lying around. Set a **$5 AWS Budget alert** on day 1 under **Billing → Budgets**.

---

## Step 2: Connect & Deploy in One Command

Open **EC2 → Instances → select `vibe-chat-test` → Connect → EC2 Instance Connect** (or SSH via `ssh -i vibe-chat-key.pem ubuntu@<EC2_PUBLIC_IP>`), then run:

```bash
git clone -b dev https://github.com/gokulmohanraj/vibe_chat.git
cd vibe_chat
chmod +x deploy/aws-ec2-setup.sh
./deploy/aws-ec2-setup.sh
```

What the script sets up automatically:
1. **1 GB swap file** (prevents out-of-memory errors on `t3.micro`)
2. **Node.js 22 LTS** (required for built-in `node:sqlite`)
3. **PM2** running `server/index.js` on port `3000` with auto-restart on reboot/crash (`instances: 1` for SQLite & Socket.IO state consistency)
4. **Nginx** reverse proxy on port `80` with **WebSocket upgrade headers** for Socket.IO and **`30M` upload limit** (for Multer 25 MB media uploads)

Your public test URL is immediately live at: `http://<EC2_PUBLIC_IP>`

---

## Step 3: Enable Free HTTPS (Required for Calls, Voice Notes & GPS)

Browsers allow chat, images, polls, events, statuses, groups, and channels over plain `http://`, **but block camera, microphone (`MediaRecorder` voice notes), WebRTC calls, and GPS geolocation unless the site uses `https://`**.

### Option A — Free DuckDNS subdomain + Let's Encrypt SSL (Permanent)
1. Sign up free at **https://www.duckdns.org** and create a subdomain (e.g., `myvibechat.duckdns.org`).
2. Paste your **EC2 Public IP** into that DuckDNS subdomain and click **Update IP**.
3. Run on the EC2 server:
   ```bash
   cd ~/vibe_chat
   DOMAIN=myvibechat.duckdns.org EMAIL=you@example.com ./deploy/aws-ec2-setup.sh
   ```
   Wait ~30 seconds — your app is now live on **`https://myvibechat.duckdns.org`** with automatic Let's Encrypt SSL renewal!

### Option B — Instant Zero-Config HTTPS (Quick Public Testing Only)
If you don't want to register DuckDNS right now, run a free temporary **Cloudflare Quick Tunnel** on the EC2 server:
```bash
curl -fsSL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o /tmp/cloudflared
chmod +x /tmp/cloudflared
/tmp/cloudflared tunnel --url http://127.0.0.1:3000
```
It prints a live `https://<random>.trycloudflare.com` URL immediately (note: the URL changes when you stop the command).

---

## Useful Operations

**Pull latest code from `dev`:**
```bash
cd ~/vibe_chat
git pull origin dev
npm ci --omit=dev
pm2 reload vibe-chat
```

**Check status & logs:**
```bash
pm2 status
pm2 logs vibe-chat --lines 50
curl http://127.0.0.1:3000/api/health
```

**Back up SQLite database & uploads:**
```bash
cp ~/vibe_chat/data/vibe_chat.db ~/vibe_chat_backup_$(date +%F).db
```

**Stop costs when not testing:**
- In **EC2 → Instances**, select `vibe-chat-test` → **Instance state → Stop instance** (note: public IP changes on restart unless you use DuckDNS + update IP, or an attached Elastic IP).

---

## Public Testing Safety Note
- Seeded demo accounts (`aarav`, `priya`, `maya`, `kabir`, `rohan`) share password `vibe1234` and are visible on the login screen for quick testing. Before opening to untrusted public users long-term, consider changing demo passwords or adding a private invite gate.
- WebRTC calls work peer-to-peer over public STUN (`stun.l.google.com:19302`) for most networks; users behind strict corporate/mobile symmetric NATs may need a TURN relay server later.
