<div align="center">

<img src="docs/screenshots/01-campus-board.png" alt="Campus Lost & Found — campus board" width="100%">

# Campus Lost & Found

**A full-stack lost-and-found platform for universities.** Report something you lost, post what you found, attach photos, search the board, and manage recovery from one clean place.

Built for **CSE363 Cloud Computing** at **Alamein International University**.

[![React](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white)](https://react.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-22-5fa04e?logo=node.js&logoColor=white)](https://nodejs.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169e1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ed?logo=docker&logoColor=white)](https://docs.docker.com/compose/)
[![AWS](https://img.shields.io/badge/AWS-EC2%20%7C%20EBS%20%7C%20S3-ff9900?logo=amazonwebservices&logoColor=white)](https://aws.amazon.com/)
[![MCP](https://img.shields.io/badge/Bonus-MCP%20%2B%20Gemini-6b4bb8)](https://modelcontextprotocol.io/)

</div>

---

## Table of contents

- [What this project is](#what-this-project-is)
- [Screenshots](#screenshots)
- [Features](#features)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Repository layout](#repository-layout)
- [Run it locally with Docker](#run-it-locally-with-docker)
- [Configuration](#configuration)
- [Tests](#tests)
- [REST API at a glance](#rest-api-at-a-glance)
- [Deploy it on AWS from scratch](#deploy-it-on-aws-from-scratch)
- [What the live AWS deployment looked like](#what-the-live-aws-deployment-looked-like)
- [Bonus: HTTPS, AI assistant and remote MCP](#bonus-https-ai-assistant-and-remote-mcp)
- [Security notes](#security-notes)
- [Troubleshooting](#troubleshooting)
- [Teardown and cost control](#teardown-and-cost-control)
- [Evidence and verification](#evidence-and-verification)
- [Team](#team)

---

## What this project is

Students lose wallets, chargers, IDs, and umbrellas every week. **Campus Lost & Found** replaces scattered group chats with one shared board:

- Anyone can browse and search lost or found reports without an account.
- Signed-in students post reports with a title, description, category, location, date, public contact phone and up to **5 photos**.
- Only the owner or an admin can edit a report, change its recovery status (`OPEN → CLAIMED → RETURNED`), delete it or manage its photos.
- An admin console manages accounts and every report on the board.
- Photos are checked by real file content, converted on the server to **WebP**, and stored outside the database (private **Amazon S3** on AWS, local Docker volume on a laptop).

The app is more than a CRUD demo: it runs as two cooperating containers, persists PostgreSQL on a separate EBS volume, stores photos in a private versioned S3 bucket, deploys through repeatable shell scripts, and ships with live evidence of persistence, snapshots, restores, failure drills and security checks.

On top of the core project there is a bonus layer: an HTTPS endpoint with Let's Encrypt, a remote **MCP server** with five bearer-protected tools, and a typed **AI assistant** powered by Google Gemini function calling that discovers and uses those tools live. The same app was also deployed separately on Microsoft Azure as an extra bonus; that deployment and its report live outside this repository.

---

## Screenshots

All screenshots below are real captures of the running application.

| Campus board | Item details |
|---|---|
| ![Campus board](docs/screenshots/01-campus-board.png) | ![Item details with photos and recovery status](docs/screenshots/02-item-details.png) |
| **Report an item** | **Admin console** |
| ![Report an item form](docs/screenshots/03-report-item.png) | ![Admin accounts and reports](docs/screenshots/04-admin-console.png) |
| **AI assistant** | **Architecture (AWS)** |
| ![AI assistant chat page](docs/screenshots/05-ai-assistant.png) | ![AWS architecture](docs/architecture-aws.png) |

The MCP bonus architecture is in [`docs/architecture-mcp.png`](docs/architecture-mcp.png), and the final written report is [`docs/Technical_Report.pdf`](docs/Technical_Report.pdf).

---

## Features

### Core application

- **Public board** with live search, type filter (Lost / Found), report totals and latest reports.
- **Item details page** with photo gallery, contact phone, reporter name, timeline and recovery status.
- **Accounts** — register, log in, log out, persistent session cookie, roles `user` and `admin`.
- **Admin console** — create accounts, promote/demote users, reset passwords, delete accounts; view, edit and delete any report.
- **Default admin bootstrap** on an empty database from environment variables.
- **Input validation** on every route: lengths, allowed categories/types/statuses, ISO dates, phone format, unique email/student ID.
- **Ownership checks** on the server: only the owner or an admin can change a report or its photos.

### Photos

- Up to **5 photos per item**, max **5 MB** each, JPEG/PNG/WebP.
- Magic-byte check + `sharp` decode with a 25 MP pixel cap (blocks decompression bombs).
- EXIF auto-rotate, resize to max 1600 px, convert to **WebP** quality 80.
- Stored in **private S3** on AWS (versioning + Block Public Access, short-lived presigned URLs) or a local Docker volume when no bucket is configured.
- Deleting a photo or a report removes the stored object and old S3 versions.

### Security

- Node `crypto.scrypt` password hashing with random 16-byte salts; timing-safe verify.
- Random 256-bit session tokens stored **hashed** in PostgreSQL; `HttpOnly`, `SameSite=Lax`, automatic `Secure` on HTTPS.
- Per-IP rate limits on auth, reports, uploads and mutations with standard `RateLimit-*` headers.
- Strict CSP and security headers on every response, parameterized SQL, escaped React output, 20 KB JSON body cap.
- PostgreSQL is never published to the host or the internet; the database security group has no 5432 rule.
- No AWS keys in code or `.env` — on EC2 the app uses the instance profile (`LabInstanceProfile` / `LabRole`) for S3 access.

### Bonus layer

- **HTTPS** via Caddy + Let's Encrypt on port 443 using a dynamic `sslip.io` hostname, while the core app stays on port 80.
- **Remote MCP server** at `/mcp` (Streamable HTTP, per-user Bearer tokens, five tools, read-only scopes, user isolation).
- **AI assistant** at `/agent`: typed multi-turn chat, Google Gemini native function calling over the live MCP tools, visible tool calls, retry and deterministic fallback planner when Gemini is rate-limited. The Gemini key stays server-side only.
- **Works with standard MCP clients** — Claude custom connector, Codex, OpenCode, or any Streamable HTTP MCP client.

---

## Architecture

![AWS architecture](docs/architecture-aws.png)

### How a request flows on AWS

```
Browser (HTTP :80 / HTTPS :443)
        │
        ▼
  Security Group cse363-app-sg   (80 & 443 public, 22 admin /32 only, no 5432)
        │
        ▼
  EC2 cse363-server · Ubuntu 24.04 · t3.small · LabInstanceProfile (LabRole)
        │
        ├── http :80  ─────────────────────────►  app container  ──►  db container
        │                                         (React + Express)     (PostgreSQL 17)
        └── https :443 ► Caddy (Let's Encrypt) ──►  app + /mcp         internal only :5432
                                                    │                    │
                                                    │ photos (WebP)      │ data files
                                                    ▼                    ▼
                                           S3 bucket (private)     EBS cse363-data 5 GiB ext4
                                           versioning + BPA        mounted at /mnt/data
```

- **VPC `cse363-vpc` `10.0.0.0/16`** with a public subnet `10.0.1.0/24` (internet route) and an isolated private subnet `10.0.2.0/24` with no internet route and no NAT gateway.
- **EBS `cse363-data` 5 GiB gp3** is formatted ext4, mounted at `/mnt/data` by UUID in `/etc/fstab`, and Docker waits for that mount. PostgreSQL writes to `/mnt/data/postgres`, so the database survives container recreation and EC2 stop/start.
- **S3 `cse363-photos-<account-id>`** is private, versioned and encrypted, reached with temporary instance-profile credentials; the browser only receives presigned URLs valid for 5 minutes.
- **Docker Compose** runs `app` and `db` on a private bridge network. Only `app` publishes a host port (`80` on EC2, `8080` locally); `db` has no `ports:` section at all.

### AI assistant + MCP

![MCP and AI assistant architecture](docs/architecture-mcp.png)

The `mcp` container (port 3001, internal only) speaks Streamable HTTP and calls the app's REST and internal APIs — it never connects to PostgreSQL. Caddy proxies `/mcp` to it over HTTPS, blocks `/api/internal/*` from the internet with a 403, and forwards everything else to `app:3000`. The in-app assistant calls the same MCP server through the internal Compose URL.

### Database schema

Four tables, created automatically on startup (`backend/db/schema.sql`):

- `users` — account details, hashed password, role, timestamps.
- `sessions` — hashed session tokens with expiry, cascading on user delete.
- `items` — report fields, status, owner, contact phone, timestamps.
- `item_photos` — storage key (`s3_key`), content type, width, height, bytes.

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite 8, React Router 7, Bootstrap 5.3, custom CSS |
| Backend | Node.js 22, Express 5, REST/JSON, `pg`, `sharp`, `multer`, `zod` |
| Auth | Server-side sessions, Node `crypto.scrypt`, roles `user` / `admin` |
| Database | PostgreSQL 17 (`postgres:17-alpine`) |
| Containers | Docker, Docker Compose (multi-stage app image, non-root runtime) |
| Cloud (core) | AWS Academy Learner Lab: VPC, EC2, EBS, S3, IAM instance profile, Security Group |
| HTTPS bonus | Caddy 2 + Let's Encrypt (TLS-ALPN-01) + `sslip.io` dynamic hostname |
| AI / MCP bonus | `@modelcontextprotocol/sdk`, Express, Google Gemini API (function calling) |
| Scripts | Bash (AWS CLI v2, Docker), Node.js smoke test |

---

## Repository layout

```
.
├── README.md                     # you are here
├── Dockerfile                    # multi-stage build: React → Express runtime, non-root user
├── compose.yaml                  # app + db + mcp services on a private bridge network
├── .env.example                  # every setting with safe placeholders
├── .dockerignore / .gitignore / .gitattributes
├── aws-check.sh                  # wrapper for scripts/aws-check.sh
├── backend/
│   ├── db/schema.sql             # tables + indexes, applied automatically
│   ├── healthcheck.js            # Docker HEALTHCHECK
│   ├── src/                      # server, app, config, auth, images, storage, rate limit, validation
│   │   ├── router files          # routes/auth.js, items.js, admin.js, agent.js, mcpInternal.js
│   │   └── agent.js              # Gemini function-calling agent + local fallback planner
│   └── test/                     # 22 unit tests (validation, images, passwords, rate limit, mcp)
├── frontend/
│   ├── index.html / vite.config.js / logo.png
│   └── src/                      # React pages, components, API client, styles
├── mcp-server/                   # remote MCP server (Streamable HTTP, 5 tools)
├── extras/https/                 # Caddyfile + compose.https.yaml + TLS notes
├── scripts/                      # AWS provisioning, mount, demo, tests, snapshot restore, cleanup
├── docs/
│   ├── Technical_Report.pdf      # final report (architecture, decisions, IAM, cost, tests)
│   ├── architecture-aws.png
│   ├── architecture-mcp.png
│   ├── screenshots/              # five PNG screenshots used in this README
│   └── experiments/Dockerfile.single-stage
└── evidence/                     # real command outputs, grouped by run
    ├── local/                    # laptop run: unit/shell tests, security headers, persistence
    ├── aws-final/                # final EC2 deployment: network, EBS, S3, IAM, MCP, Gemini, HTTPS
    ├── aws/ and aws-c/           # earlier deployment / checkpoint runs kept for history
    ├── image-comparison.txt
    └── local-clean-deploy.txt
```

---

## Run it locally with Docker

**Prerequisites:** Docker Desktop on Windows/macOS or Docker Engine + Compose plugin on Linux. Git Bash is optional for the shell tests on Windows.

1. Create your private environment file and set a database password:

   ```powershell
   Copy-Item .env.example .env
   notepad .env
   ```

   At minimum set `DB_PASSWORD`, `MCP_INTERNAL_TOKEN` and `MCP_TOKENS` (you can leave the Gemini key empty; the assistant falls back to a deterministic planner). For a laptop the defaults for `APP_PORT=8080` and the admin account are ready to use.

2. Build and start everything:

   ```powershell
   docker compose up -d --build
   ```

3. Confirm the containers are healthy (usually within 20 seconds):

   ```powershell
   docker compose ps
   ```

4. Open **http://localhost:8080**.

On an empty database the app creates the default admin from `.env`:

| Account | Email | Password | Where |
|---|---|---|---|
| Admin | `admin@campus.local` | `Admin@12345` | `/admin` |
| New users | — | — | register at `/register` |

Change the admin credentials for anything beyond a local demo. Photo storage automatically falls back to a local volume when `S3_BUCKET` is empty, so the complete upload → WebP → gallery flow works without an AWS account.

**Useful Compose commands**

| Task | Command |
|---|---|
| Follow app logs | `docker compose logs -f app` |
| Follow MCP logs | `docker compose logs -f mcp` |
| Open the database shell | `docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'` |
| Restart only the app | `docker compose restart app` |
| Rebuild after code changes | `docker compose up -d --build` |
| Stop and keep data | `docker compose down` |
| Stop and delete all data | `docker compose down -v` |

### Development without Docker (optional)

Run PostgreSQL somewhere, then:

```powershell
# terminal 1 — API on :3000
cd backend
$env:DB_NAME='lostfound'; $env:DB_USER='postgres'; $env:DB_PASSWORD='<your-password>'
npm ci; npm run dev

# terminal 2 — Vite dev server on :5173 with /api proxy
cd frontend
npm ci; npm run dev
```

---

## Configuration

All settings live in `.env` (never committed). `.env.example` documents every option with safe placeholders.

| Variable | Purpose | Default / example |
|---|---|---|
| `DB_NAME` / `DB_USER` / `DB_PASSWORD` | PostgreSQL database and credentials | `lostfound` / `lostfound_app` / set your own |
| `APP_PORT` | Host port published by the app container | `8080` locally, `80` on EC2 |
| `ADMIN_NAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` | First admin on an empty database | `Campus Admin` / `admin@campus.local` / `Admin@12345` |
| `SESSION_HOURS` / `COOKIE_SECURE` | Session lifetime and cookie behaviour | `168` / auto (`Secure` on HTTPS) |
| `DB_DATA` | Host folder or volume for PostgreSQL data | `pgdata` volume locally, `/mnt/data/postgres` on EC2 |
| `S3_BUCKET` / `AWS_REGION` | Private S3 bucket for photos; empty = local uploads | `cse363-photos-<account>` / `us-east-1` |
| `MAX_PHOTOS_PER_ITEM` / `PHOTO_MAX_DIMENSION` / `PHOTO_WEBP_QUALITY` | Photo processing limits | `5` / `1600` / `80` |
| `RATE_LIMIT_*` | Per-IP limits for API, auth, reports, uploads, mutations | `300` / `40` / `30` / `60` / `120` per 15 min |
| `TRUST_PROXY` / `SITE_ADDRESS` | Behind Caddy: trust proxy and the HTTPS hostname | `1` / `<ip-dashed>.sslip.io` |
| `MCP_INTERNAL_TOKEN` | Shared secret between app and MCP server | random 64-hex |
| `MCP_TOKENS` | `token:email:role:scope` entries, comma separated (`read` or `readwrite`) | placeholders in `.env.example` |
| `MCP_URL` / `MCP_AGENT_MAX_STEPS` | Internal MCP URL and tool-loop limit | `http://mcp:3001/mcp` / `6` |
| `GEMINI_API_KEY` / `GEMINI_MODEL` / `GEMINI_FALLBACK_MODEL` | Server-side Gemini access for `/agent` | empty = local planner; `gemini-3.5-flash-lite` / `gemini-flash-latest` |
| `LLM_BASE_URL` / `LLM_MODEL` / `LLM_API_KEY` | Legacy OpenAI-compatible fallback when Gemini is unset | empty |

Generate random secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## Tests

**Unit tests (22, Node built-in test runner):**

```powershell
cd backend
npm ci
npm test
```

**End-to-end shell suites** (stack must be running; Git Bash or Linux):

```bash
bash scripts/smoke-test.sh http://localhost:8080   # 7 checks  — health, register, login, report, read, update, cleanup
bash scripts/photo-test.sh http://localhost:8080   # 10 checks — upload, WebP conversion, limits, delete
bash scripts/auth-test.sh  http://localhost:8080   # 26 checks — accounts, ownership, admin rules
```

**MCP smoke test** (12 checks — 401s, tool schemas, read/write chain, user isolation, read-only rejection):

```bash
node scripts/mcp-smoke-test.mjs https://<host>/mcp <token>
```

The final recorded results and the full checklist are in [`evidence/local/`](evidence/local) and [`evidence/aws-final/`](evidence/aws-final). During the final verification all unit tests passed (22/22) and the live AWS run passed the smoke, photo, auth, MCP and Gemini checks.

---

## REST API at a glance

Base URL: `http://localhost:8080` locally, `http://<EC2-IP>` or `https://<host>` on AWS. Every error has the shape `{"errors":["message"]}`. Public reads need no account; writes require the `lf_session` cookie.

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/health` | public | App + database health |
| `POST` | `/api/auth/register` | public | Create a normal account and sign in |
| `POST` | `/api/auth/login` | public | Sign in |
| `POST` | `/api/auth/logout` | any | Revoke the current session |
| `GET` | `/api/auth/me` | any | Current user |
| `GET` | `/api/items` | public | List / search items (`search`, `type`, `category`, `status`) |
| `GET` | `/api/items/:id` | public | One item with owner, phone and all photos |
| `GET` | `/api/items/stats` / `/api/items/meta` | public | Totals + newest items / allowed values + photo limits |
| `POST` | `/api/items` | signed-in | Create a LOST or FOUND report |
| `PUT` | `/api/items/:id` | owner / admin | Edit all fields including status |
| `PATCH` | `/api/items/:id/status` | owner / admin | Change status (`OPEN`, `CLAIMED`, `RETURNED`) |
| `DELETE` | `/api/items/:id` | owner / admin | Delete report and stored photos |
| `POST` | `/api/items/:id/photos` | owner / admin | Upload 1–5 photos (`photos` field) |
| `DELETE` | `/api/items/:id/photos/:photoId` | owner / admin | Remove one photo from database + storage |
| `GET` | `/api/admin/users` | admin | List accounts with report counts |
| `POST` | `/api/admin/users` | admin | Create an account |
| `PATCH` | `/api/admin/users/:id/role` | admin | Promote / demote |
| `PATCH` | `/api/admin/users/:id/password` | admin | Reset password (revokes that user's sessions) |
| `DELETE` | `/api/admin/users/:id` | admin | Delete account and its reports/photos |
| `POST` | `/api/agent/chat` | signed-in | AI assistant chat turn |
| `POST` | `/mcp` | Bearer token | Remote MCP server (Streamable HTTP) |
| `GET` | `/mcp/health` | internal | MCP container health |

Example — create a report:

```bash
curl -b cookies.txt -X POST http://localhost:8080/api/items \
  -H "Content-Type: application/json" \
  -d '{"title":"Black backpack","description":"Black Adidas backpack with a laptop inside","category":"Bags & Wallets","type":"LOST","location":"Library, 2nd floor","contact_phone":"+20 100 123 4567","date_reported":"2026-12-14"}'
```

Rate limits (per IP, 15-minute window, all configurable): API `300`, auth `40`, report creation `30`, photo uploads `60`, mutations `120`. Over-limit responses return `429` with `Retry-After`.

---

## Deploy it on AWS from scratch

The project targets the **AWS Academy Learner Lab** (`us-east-1`, Ubuntu 24.04 LTS, `t3.small`, lab role). You need AWS CLI v2 credentials from the Learner Lab terminal exported in your shell (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`), plus Git Bash/WSL on Windows.

### 1. Create the network and the EC2 instance

```bash
bash scripts/aws-create-infra.sh
```

This script creates:

- VPC `cse363-vpc` (`10.0.0.0/16`), public subnet `10.0.1.0/24` with route to an Internet Gateway, and private subnet `10.0.2.0/24` with no internet route.
- Security group `cse363-app-sg`: TCP 80 from the internet, TCP 22 only from your current public IP `/32` (`SSH_CIDR` or auto-detected; update later with `bash scripts/restrict-ssh.sh`), nothing for 5432.
- Key pair `cse363-key` saved to `./cse363-key.pem` (git-ignored).
- Ubuntu 24.04 LTS `t3.small` instance `cse363-server` with `LabInstanceProfile` and user data `scripts/ec2-bootstrap.sh`, which installs Docker Engine, Compose, Buildx, Git and AWS CLI v2.

Resource IDs are printed and written to `cse363-ids.env`.

### 2. Create the persistent storage

```bash
bash scripts/aws-create-storage.sh
```

- Creates a **5 GiB gp3 EBS volume** `cse363-data` in the same availability zone as the instance and attaches it as `/dev/sdf`.
- Creates a unique **S3 bucket** `cse363-photos-<account-id>` with Block Public Access ON and versioning ON, and uploads two versions of a small demo object so version history is visible.

### 3. Mount the EBS volume on the instance

```bash
scp -i cse363-key.pem scripts/ec2-mount-ebs.sh ubuntu@<PUBLIC_IP>:/tmp/
ssh -i cse363-key.pem ubuntu@<PUBLIC_IP> "sudo bash /tmp/ec2-mount-ebs.sh <VOLUME_ID>"
```

The script formats the blank volume as ext4 (never touches a volume that already has a filesystem), mounts it at `/mnt/data`, adds an `/etc/fstab` entry by UUID and creates `/mnt/data/postgres`. Docker is configured to wait for that mount on boot.

### 4. Upload the application and configure it

Copy the project to the instance:

```bash
# from your laptop, inside the project folder
scp -i cse363-key.pem -r . ubuntu@<PUBLIC_IP>:/home/ubuntu/campus-lost-found
# or, once the repo is on GitHub:
# ssh -i cse363-key.pem ubuntu@<PUBLIC_IP> "git clone <repo-url> /home/ubuntu/campus-lost-found"
```

Create `.env` on EC2 (never commit it):

```bash
cd /home/ubuntu/campus-lost-found
cp .env.example .env
nano .env
```

Settings that matter on EC2:

```env
DB_NAME=lostfound
DB_USER=lostfound_app
DB_PASSWORD=<strong-random-password>
APP_PORT=80
DB_DATA=/mnt/data/postgres
S3_BUCKET=cse363-photos-<account-id>
AWS_REGION=us-east-1
# Bonus (optional but enabled in the live deployment)
TRUST_PROXY=1
SITE_ADDRESS=<ip-with-dashes>.sslip.io
MCP_INTERNAL_TOKEN=<random-64-hex>
MCP_TOKENS=<alice-token>:mcp.alice@campus.local:user:readwrite,<bob-token>:mcp.bob@campus.local:user:readwrite,<readonly-token>:mcp.alice@campus.local:user:read
GEMINI_API_KEY=<your-google-ai-studio-key>
GEMINI_MODEL=gemini-3.5-flash-lite
```

Lock the file down with `chmod 600 .env`.

### 5. Start the stack

```bash
sudo docker compose -f compose.yaml -f extras/https/compose.https.yaml up -d --build
sudo docker compose -f compose.yaml -f extras/https/compose.https.yaml ps
curl -sS http://localhost/api/health     # {"status":"ok","database":"connected"}
```

For the core HTTP-only stack leave out the second compose file:

```bash
sudo docker compose up -d --build
```

Open `http://<PUBLIC_IP>` and `https://<ip-with-dashes>.sslip.io` (if HTTPS is enabled). The app container publishes port 80; Caddy adds port 443; the database stays internal.

### 6. HTTPS bonus (Caddy + Let's Encrypt + sslip.io)

`extras/https/compose.https.yaml` adds a Caddy 2 container that:

- listens on `443` and `443/udp` (HTTP/2 + HTTP/3), obtains a Let's Encrypt certificate with the TLS-ALPN-01 challenge, and proxies to `app:3000`;
- proxies `/mcp` to `mcp:3001`;
- returns `403` for `/api/internal/*` from the public internet;
- disables HTTP→HTTPS redirects so the core HTTP endpoint on port 80 keeps working directly on the app.

Requirements: port 443 open in the security group, `SITE_ADDRESS=<ip-dashed>.sslip.io` and `TRUST_PROXY=1` in `.env`. Certificates renew automatically.

> Learner Lab gives the instance a **new public IP after every stop/start**, so the sslip.io hostname changes too. `scripts/demo-start.sh` handles this: it starts the instance if needed, waits for health, reads the new IP, updates `SITE_ADDRESS` over SSH via `scripts/ec2-sync-https-address.sh`, reconciles the HTTPS stack so Caddy gets a fresh certificate, and prints the new URLs.

### 7. One-command demo start

With Learner Lab temporary credentials exported in your shell:

```bash
bash scripts/demo-start.sh
# READY  http://<NEW_PUBLIC_IP>
# READY  https://<ip-dashed>.sslip.io
```

The containers, Docker service, EBS mount and Caddy all come back automatically; the database and photos persist across the stop/start.

### 8. Verify the deployment

```bash
bash scripts/smoke-test.sh  http://<PUBLIC_IP>     # 7 checks
bash scripts/photo-test.sh  http://<PUBLIC_IP>     # 10 checks
bash scripts/auth-test.sh   http://<PUBLIC_IP>     # 26 checks
bash scripts/aws-check.sh | tee ~/aws-check.txt    # read-only AWS CLI evidence (STS, EC2, EBS, S3)
bash scripts/aws-network-check.sh                  # VPC, subnets, routes, SG checks
bash scripts/ebs-backup-restore-test.sh            # snapshot → new volume → compare rows → PASS
node scripts/mcp-smoke-test.mjs https://<host>/mcp <token>
```

Additional operational scripts:

| Script | What it does |
|---|---|
| `scripts/ec2-bootstrap.sh` | Install Docker, Compose, Buildx, Git and AWS CLI v2 (runs as EC2 user data or manually with `sudo`) |
| `scripts/restrict-ssh.sh` | Replace the port-22 rule with your current public IP `/32` |
| `scripts/ec2-sync-https-address.sh` | Run on EC2: refresh `SITE_ADDRESS` + Caddy certificate after an IP change |
| `scripts/aws-ops-report.sh` | Read-only status report of the whole deployment |
| `scripts/aws-cleanup.sh` | Preview by default, `--delete` to remove everything tagged for the project |
| `scripts/mcp-smoke-test.mjs` | 12-check MCP protocol test (auth, schemas, isolation, read-only rejection) |

---

## What the live AWS deployment looked like

Recorded December 18–19, 2026 in the AWS Academy Learner Lab account `658588644010`, region `us-east-1`. The public IP changes whenever the lab session stops and starts; the IDs below are from the final verified run (`evidence/aws-final/deployment-ids.env`).

| Resource | Identifier / value |
|---|---|
| VPC | `vpc-065f6fda5aca28451` · `cse363-vpc` `10.0.0.0/16` |
| Public subnet | `subnet-097b4751313d39969` · `10.0.1.0/24` |
| Private subnet | `subnet-0e03148ceebd8adb8` · `10.0.2.0/24` (no internet route) |
| Internet gateway | `igw-04e516e3baffc681a` |
| Route tables | public `rtb-000c002a73233ce57`, private `rtb-0ddd1e466f91a79e6` |
| Security group | `sg-045d24f2cf8494fec` · `cse363-app-sg` |
| EC2 instance | `i-084f5ccf862305fc3` · `cse363-server` · `t3.small` · Ubuntu 24.04.5 LTS |
| EBS data volume | `vol-03b495906a536b59a` · `cse363-data` 5 GiB gp3 ext4 at `/mnt/data` |
| Snapshot | `snap-061fc8d1a7ebb7e9d` |
| S3 bucket | `cse363-photos-658588644010` (private, versioned) |
| Deployment URLs at capture time | `http://44.222.174.2` and `https://44-222-174-2.sslip.io` |
| Admin login | `admin@campus.local` / `Admin@12345` (synthetic demo data only) |

Verified during that run:

- **Persistence:** containers recreated and EC2 stopped/started → same items, accounts and photos came back; PostgreSQL files lived on `/mnt/data` (EBS) and photos in S3.
- **Snapshot restore:** `scripts/ebs-backup-restore-test.sh` snapshotted the live volume, created a new volume from the snapshot, mounted it at `/mnt/restore`, compared PostgreSQL rows, and finished with `RESTORE TEST: PASS`.
- **IAM least privilege:** the instance uses `LabInstanceProfile`; an attempt to create an IAM user with those credentials returned `AccessDenied` (`evidence/aws-final/iam-denied-test.txt`).
- **Network restrictions:** port 22 was reachable only from the owner `/32`; public port 80 was open; PostgreSQL was never exposed; the private subnet had no internet route.
- **MCP + Gemini:** the MCP smoke test passed 12/12 against the live HTTPS endpoint; the `/agent` chat created, listed and updated a report through live tools; no Gemini key appeared in the frontend bundle, logs or Git (`evidence/aws-final/mcp-live.txt`, `gemini-live.txt`, `no-voice-live.txt`).
- **HTTPS:** valid Let's Encrypt certificate on 443 while port 80 stayed live (`evidence/aws-final/https-live.txt`).

Raw outputs for all of this are in [`evidence/aws-final/`](evidence/aws-final); the final report is [`docs/Technical_Report.pdf`](docs/Technical_Report.pdf).

---

## Bonus: HTTPS, AI assistant and remote MCP

### Remote MCP server

The MCP server (`mcp-server/src/server.js`) is a Node 22 service using the official `@modelcontextprotocol/sdk` over Streamable HTTP at `/mcp`. Every request needs `Authorization: Bearer <token>`; tokens map to real application accounts through `MCP_TOKENS` using the format `token:email:role:scope` (`scope` is `readwrite` or `read`).

| Tool | Type | Scope | What it does |
|---|---|---|---|
| `search_items` | read | read / readwrite | Search the public board by text, type, category, status and limit |
| `get_item` | read | read / readwrite | Fetch one report with full details and photo metadata |
| `list_my_items` | read (user-scoped) | read / readwrite | List only the reports owned by the token's user |
| `create_item` | write | readwrite only | Create a LOST or FOUND report as the mapped user |
| `update_item_status` | write | readwrite only | Update status of your own report (admins can update any report) |

Security model:

- Missing or invalid token → HTTP `401` with a `WWW-Authenticate: Bearer` header.
- Owner identity always comes from the token, never from tool arguments.
- Read-only tokens get an error if they try to write.
- The MCP server never touches PostgreSQL; it calls the app REST API and the protected internal API using `MCP_INTERNAL_TOKEN`.
- `/api/internal/*` is blocked from the internet by Caddy (403) and also requires the shared secret.
- Logs include tool name, caller email, role, scope and status — never tokens or passwords.

Connect a client:

**Claude (custom connector):** Settings → Connectors → Add custom connector. URL `https://<host>/mcp`, header `Authorization: Bearer <token>`.

**Codex (`~/.codex/config.toml`):**

```toml
[mcp_servers.campus_lost_found]
url = "https://<host>/mcp"
bearer_token_env_var = "MY_PROJECT_MCP_TOKEN"
```

Export the token in the environment instead of hard-coding it in the file.

**OpenCode:**

```bash
opencode mcp add campus_lost_found \
  --url https://<host>/mcp \
  --header "Authorization=Bearer <token>"
opencode mcp list   # campus_lost_found  connected
```

**In-app assistant (`/agent`):** sign in as a user mapped in `MCP_TOKENS`, open `/agent` and type a request. Example:

> Create a FOUND report for "Blue backpack" in category Bags & Wallets, found at Main Library, contact phone 01012345678. Then list my items and update its status to RETURNED.

The page shows every tool call and its result. The backend uses Google Gemini native function calling (`GEMINI_MODEL=gemini-3.5-flash-lite`, falling back to `gemini-flash-latest` on 404), keeps the last 12 messages of history, retries twice on 429/503/timeouts, then falls back to a deterministic local planner over the same live tools so a task can still finish when the free-tier quota is hit. The assistant is typed chat only; voice input was removed to keep the page simple. `GEMINI_API_KEY` exists only in the server `.env` — never in the browser bundle, logs or Git.

---

## Security notes

- `.env`, `*.pem` and `*.key` are git-ignored and excluded from the Docker build context. `.env.example` contains placeholders only.
- No AWS credentials live in code, images or `.env`; on EC2 the AWS SDK uses the instance profile.
- The photo bucket is private; browsers receive presigned URLs that expire after 5 minutes. Locally photos are served read-only from `/media/...`.
- PostgreSQL listens only inside the Compose network and is not reachable from the host or the internet.
- Passwords use `crypto.scrypt` with a fresh salt; session tokens are stored as SHA-256 hashes and sent in an `HttpOnly`, `SameSite=Lax` cookie that becomes `Secure` on HTTPS.
- Public registration always creates a normal `user`; only admins can promote accounts or reset passwords. Admins cannot demote or delete themselves, and the last admin cannot be removed.
- Rate limiting and CSP/security headers are applied on every route.
- Synthetic test data only. Replace the default admin credentials and every placeholder secret before any real deployment.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `failed to connect to the docker API ... dockerDesktopLinuxEngine` | Start Docker Desktop and wait until the engine is running |
| `DB_NAME is not set - copy .env.example to .env` | Create `.env` from the example |
| Port 8080 already in use | Change `APP_PORT` in `.env`, e.g. to `8081` |
| `app` container stays unhealthy | `docker compose logs app`; usually a wrong database password. If you changed `DB_PASSWORD` after the first start, the existing volume still has the old password — restore it or reset with `docker compose down -v` |
| `npm ci` fails during image build | Network hiccup; run `docker compose build` again |
| `https://<old-ip>.sslip.io` fails after stop/start | The Learner Lab IP changed; run `bash scripts/demo-start.sh` to refresh the sslip.io hostname and certificate |
| `401 Unauthorized` from `/mcp` | Header must be exactly `Authorization: Bearer <token>` and the token must exist in `MCP_TOKENS` |
| Agent says no read/write token is mapped | Add the signed-in account's email to a `readwrite` entry in `MCP_TOKENS` and restart the app |
| Claude/Codex/OpenCode cannot connect after restart | Update the client URL to the new `<ip-dashed>.sslip.io` host from `demo-start.sh` |

---

## Teardown and cost control

**Local:**

```powershell
docker compose down        # keep data
docker compose down -v     # delete data as well (irreversible)
```

**AWS** — preview first, then delete after the final demo (run from CloudShell or any machine with lab credentials; the EC2 instance deletes itself, so do not run it on the instance):

```bash
bash scripts/aws-cleanup.sh              # read-only preview
bash scripts/aws-cleanup.sh --delete     # type cse363 to confirm
```

It removes the EC2 instance, EBS volumes, snapshots, S3 bucket and all versions, security group, subnets, route tables, internet gateway and VPC tagged `Project=cse363`. Delete your local `cse363-key.pem` afterwards.

Approximate Learner Lab cost while the deployment is up: `t3.small` is the main item, the 5 GiB gp3 volume is around $0.40/month, and S3 storage for a few demo photos is cents. Stop or delete resources after grading.

---

## Evidence and verification

Everything in `evidence/` is real output captured while building and testing the project, not hand-written samples:

| Folder / file | What it contains |
|---|---|
| `evidence/local/` | Unit and shell test outputs, Docker build/start, security headers, rate limits, persistence after `down`/`up`, failure drills, secrets scan |
| `evidence/aws-final/` | Final EC2 deployment: `aws-check.txt`, `aws-network-check.txt`, `aws-ops-report.txt`, `ebs-mount-ec2.txt`, `snapshot-restore-aws.txt`, `stop-start-ec2.txt`, `ec2-runtime-persistence.txt`, `iam-denied-test.txt`, `sg-ssh-restrict.txt`, `smoke-test-aws.txt`, `photo-test-aws.txt`, `failure-drills-aws.txt`, `https-live.txt`, `mcp-live.txt`, `gemini-live.txt`, `no-voice-live.txt`, `cleanup-preview.txt` |
| `evidence/aws/` and `evidence/aws-c/` | Earlier deployment and checkpoint runs (network, S3, EBS, snapshots, failure drills) kept for history |
| `evidence/image-comparison.txt` | Single-stage vs multi-stage Docker image size comparison |
| `evidence/local-clean-deploy.txt` | Clean local rebuild from scratch |
| `docs/Technical_Report.pdf` | Final report: architecture decisions, security, IAM, cost, testing |
| `docs/screenshots/` | Five PNG screenshots of the running app |

---

## Team

**CSE363 Cloud Computing — Alamein International University**

| # | Name | Student ID |
|---|---|---:|
| 1 | Sohaib Ahmed Yahya | 23101408 |
| 2 | Youssef Mohamed Ghait | 23101516 |
| 3 | Abdelrahman Mohamed Ibrahim | 23101417 |
| 4 | Abdelrahman Ibrahim Abdelbary | 23101411 |
| 5 | Mohamed Raafat Hassan | 23100181 |
| 6 | Yehia Mohamed Gaber | 23101609 |

<div align="center">

*Built with React, Node.js, PostgreSQL, Docker and a lot of curiosity.*

</div>
