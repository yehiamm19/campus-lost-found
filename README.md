<div align="center">

<img src="docs/screenshots/01-campus-board.png" alt="Campus Lost & Found campus board" width="100%">

# Campus Lost & Found

A lost and found board for universities. Students report lost items, post things they found, add photos and search the board to get stuff back to its owner.

Course project for **CSE363 Cloud Computing** at **Alamein International University**.

[![React](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white)](https://react.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-22-5fa04e?logo=node.js&logoColor=white)](https://nodejs.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169e1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ed?logo=docker&logoColor=white)](https://docs.docker.com/compose/)
[![AWS](https://img.shields.io/badge/AWS-EC2%20%7C%20EBS%20%7C%20S3-ff9900?logo=amazonwebservices&logoColor=white)](https://aws.amazon.com/)
[![MCP](https://img.shields.io/badge/Bonus-MCP%20%2B%20Gemini-6b4bb8)](https://modelcontextprotocol.io/)

</div>

---

## Contents

- [About the project](#about-the-project)
- [Screenshots](#screenshots)
- [Features](#features)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Project layout](#project-layout)
- [Run it locally with Docker](#run-it-locally-with-docker)
- [Configuration](#configuration)
- [Tests](#tests)
- [REST API](#rest-api)
- [Deploy it on AWS from scratch](#deploy-it-on-aws-from-scratch)
- [The live AWS deployment](#the-live-aws-deployment)
- [Bonus work: HTTPS, AI assistant and remote MCP](#bonus-work-https-ai-assistant-and-remote-mcp)
- [Security notes](#security-notes)
- [Troubleshooting](#troubleshooting)
- [Teardown and cost](#teardown-and-cost)
- [Evidence](#evidence)
- [Team](#team)

---

## About the project

Students lose wallets, chargers, IDs and umbrellas all the time. Campus Lost & Found puts all of that in one place instead of scattered group chats.

Anyone can browse and search the board without an account. Once signed in a student can post a lost or found report with a title, description, category, location, date, contact phone and up to 5 photos. Only the owner or an admin can edit a report, change its status from `OPEN` to `CLAIMED` or `RETURNED`, delete it or manage its photos. The admin page lets admins manage accounts and every report on the board. Photos are checked by real file content, converted to WebP on the server and stored outside the database. On AWS they go to a private S3 bucket. On a laptop they go to a local Docker volume.

We did not stop at a basic CRUD app. The project runs as two containers, stores PostgreSQL on a separate EBS volume, keeps photos in a private versioned S3 bucket, and includes shell scripts that build the AWS infrastructure and test it. All real command outputs are saved in `evidence/`.

We also added a bonus layer on top of the core project. It includes HTTPS with Let's Encrypt, a remote MCP server with five protected tools, and a typed AI assistant that uses Google Gemini function calling to work with those tools. The same app was deployed on Microsoft Azure as a separate bonus, but that work lives outside this repository.

---

## Screenshots

These are real captures of the running app.

| Campus board | Item details |
|---|---|
| ![Campus board](docs/screenshots/01-campus-board.png) | ![Item details with photos and recovery status](docs/screenshots/02-item-details.png) |
| **Report an item** | **Admin console** |
| ![Report an item form](docs/screenshots/03-report-item.png) | ![Admin accounts and reports](docs/screenshots/04-admin-console.png) |
| **AI assistant** | **MCP architecture** |
| ![AI assistant chat page](docs/screenshots/05-ai-assistant.png) | ![MCP and AI assistant architecture](docs/architecture-mcp.png) |
| **Live AI agent tool calls** | **Claude custom connector** |
| ![AI agent showing chained MCP tool calls](docs/screenshots/07-live-ai-agent-tool-calls.png) | ![Claude using the Campus Lost and Found connector](docs/screenshots/08-claude-custom-connector-live.png) |

The AWS architecture diagram is in [`docs/architecture-aws.png`](docs/architecture-aws.png). The final report is [`docs/Technical_Report.pdf`](docs/Technical_Report.pdf).

---

## Features

### Core app

- Public board with search, Lost and Found filters, report totals and the latest reports.
- Item page with photo gallery, contact phone, reporter name, date and recovery status.
- Accounts with register, login, logout, session cookies and two roles: `user` and `admin`.
- Admin console to create accounts, change roles, reset passwords and delete accounts. Admins can also edit or delete any report.
- A default admin account is created on the first run from environment variables.
- Input validation on every route for lengths, categories, types, statuses, dates, phones and unique email or student ID.
- Server side ownership checks so only the owner or an admin can change a report or its photos.

### Photos

- Up to 5 photos per item and 5 MB per photo. JPEG, PNG and WebP are accepted.
- File type is checked by magic bytes and decoded with `sharp`. There is a 25 megapixel cap to block decompression bombs.
- Images are rotated by EXIF, resized to 1600 px max and converted to WebP at quality 80.
- On AWS photos go to a private S3 bucket with versioning and Block Public Access turned on. The browser only gets short lived presigned URLs.
- On a laptop with no S3 bucket set the app stores photos in a Docker volume and serves them from `/media`.
- Deleting a photo or a report removes the stored object and old S3 versions as well.

### Security

- Passwords are hashed with Node `crypto.scrypt` and a random salt.
- Session tokens are 256 bit random values stored hashed in PostgreSQL. The cookie is `HttpOnly` and `SameSite=Lax`, and becomes `Secure` automatically on HTTPS.
- Per IP rate limits cover auth, reports, uploads and general changes. Responses include `RateLimit-*` headers.
- Strict CSP and security headers on every response. SQL is parameterized and React escapes user text. JSON bodies are capped at 20 KB.
- PostgreSQL is never published to the host or the internet. There is no 5432 rule in the security group.
- No AWS keys in code or `.env`. On EC2 the app gets temporary credentials from the instance profile `LabInstanceProfile` with `LabRole`.

### Bonus work

- HTTPS through Caddy and Let's Encrypt on port 443 with an `sslip.io` hostname. The core app still works on port 80.
- Remote MCP server at `/mcp` using Streamable HTTP, per user Bearer tokens, five tools, read only scopes and user isolation.
- AI assistant page at `/agent` with typed chat, conversation history, Google Gemini function calling over the live MCP tools and a local fallback planner when Gemini is busy. The Gemini key stays on the server.
- Works with any Streamable HTTP MCP client, including a Claude custom connector, Codex and OpenCode.

---

## Architecture

![AWS architecture](docs/architecture-aws.png)

### Request flow on AWS

```
Browser (HTTP :80 or HTTPS :443)
        |
        v
  Security Group cse363-app-sg   (80 and 443 public, 22 admin /32 only, no 5432)
        |
        v
  EC2 cse363-server   Ubuntu 24.04   t3.small   LabInstanceProfile (LabRole)
        |
        +-- http :80  -------------------------->  app container  --->  db container
        |                                         React + Express       PostgreSQL 17
        +-- https :443 -> Caddy (Let's Encrypt)    and /mcp             internal only :5432
                                                     |
                                                     | photos (WebP)       data files
                                                     v                     v
                                            S3 bucket (private)     EBS cse363-data 5 GiB ext4
                                            versioning and BPA      mounted at /mnt/data
```

- The VPC `cse363-vpc` uses `10.0.0.0/16` with a public subnet `10.0.1.0/24` that has an internet route, and a private subnet `10.0.2.0/24` with no internet route and no NAT gateway.
- The EBS volume `cse363-data` is 5 GiB gp3. It is formatted ext4, mounted at `/mnt/data` by UUID in `/etc/fstab`, and Docker waits for the mount to be ready. PostgreSQL writes to `/mnt/data/postgres`, so data survives container recreation and EC2 stop or start.
- The S3 bucket `cse363-photos-<account-id>` is private and versioned. The app reaches it with temporary credentials from the instance profile. Browsers only receive presigned URLs that expire after 5 minutes.
- Docker Compose runs `app` and `db` on a private bridge network. Only `app` publishes a host port. That port is 80 on EC2 and 8080 locally. The `db` service has no `ports` section at all.

### AI assistant and MCP

![MCP and AI assistant architecture](docs/architecture-mcp.png)

The `mcp` container listens on port 3001 inside the Compose network. It speaks Streamable HTTP and calls the app REST API and the internal API. It never connects to PostgreSQL. Caddy proxies `/mcp` to it over HTTPS, returns 403 for `/api/internal/*` from the internet, and forwards everything else to `app:3000`. The `/agent` page talks to the same MCP server through the internal URL.

### Database schema

There are four tables and the app creates them on startup from `backend/db/schema.sql`.

- `users` holds accounts, hashed passwords, roles and timestamps.
- `sessions` holds hashed session tokens with an expiry and cascades on user delete.
- `items` holds report fields, status, owner, phone and timestamps.
- `item_photos` holds the storage key `s3_key`, content type, width, height and bytes.

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite 8, React Router 7, Bootstrap 5.3, custom CSS |
| Backend | Node.js 22, Express 5, REST JSON API, `pg`, `sharp`, `multer`, `zod` |
| Auth | Server side sessions, Node `crypto.scrypt`, roles `user` and `admin` |
| Database | PostgreSQL 17 using `postgres:17-alpine` |
| Containers | Docker and Docker Compose with a multi stage app image and non root runtime |
| Cloud | AWS Academy Learner Lab: VPC, EC2, EBS, S3, IAM instance profile, Security Group |
| HTTPS bonus | Caddy 2, Let's Encrypt with TLS ALPN 01 and an `sslip.io` hostname |
| AI and MCP bonus | `@modelcontextprotocol/sdk`, Express, Google Gemini API function calling |
| Scripts | Bash with AWS CLI v2 and Docker, plus one Node smoke test |

---

## Project layout

```
.
├── README.md
├── START-AWS.cmd                 # Windows launcher: starts AWS, syncs HTTPS, prints both READY links
├── Dockerfile                    # multi stage build: React, then Express runtime as non root
├── compose.yaml                  # app, db and mcp on a private bridge network
├── .env.example                  # every setting with safe placeholders
├── .dockerignore
├── .gitignore
├── .gitattributes
├── aws-check.sh                  # wrapper for scripts/aws-check.sh
├── backend/
│   ├── db/schema.sql             # tables and indexes, applied on startup
│   ├── healthcheck.js            # Docker HEALTHCHECK
│   ├── src/
│   │   ├── server.js, app.js, config.js, db.js
│   │   ├── auth.js, passwords.js, validation.js, rateLimit.js
│   │   ├── images.js, storage.js, agent.js, mcpTokens.js
│   │   └── routes/               # auth.js, items.js, admin.js, agent.js, mcpInternal.js
│   └── test/                     # 22 unit tests
├── frontend/
│   ├── index.html, vite.config.js, logo.png
│   └── src/                      # pages, components, API client, styles
├── mcp-server/                   # remote MCP server with five tools
├── extras/https/                 # Caddyfile, compose.https.yaml and the EC2 boot HTTPS sync unit
├── scripts/                      # AWS build scripts, tests, restore test, cleanup and start-aws.ps1
├── docs/
│   ├── Technical_Report.pdf
│   ├── architecture-aws.png
│   ├── architecture-mcp.png
│   ├── screenshots/              # five PNG screenshots used in this README
│   └── experiments/Dockerfile.single-stage
└── evidence/
    ├── local/                    # laptop run outputs
    ├── aws-final/                # final EC2 deployment outputs
    ├── aws/ and aws-c/           # older runs kept for history
    ├── image-comparison.txt
    └── local-clean-deploy.txt
```

---

## Run it locally with Docker

You need Docker Desktop on Windows or macOS, or Docker Engine with the Compose plugin on Linux. Git Bash is optional on Windows for the shell tests.

1. Create your env file and set a database password.

   ```powershell
   Copy-Item .env.example .env
   notepad .env
   ```

   Set `DB_PASSWORD`, `MCP_INTERNAL_TOKEN` and `MCP_TOKENS` at least. You can leave the Gemini key empty and the assistant will use the local fallback planner. The defaults for port `8080` and the admin account work fine on a laptop.

2. Build and start everything.

   ```powershell
   docker compose up -d --build
   ```

3. Check that the containers are healthy. It usually takes around 20 seconds.

   ```powershell
   docker compose ps
   ```

4. Open **http://localhost:8080**.

On an empty database the app creates the default admin from `.env`.

| Account | Email | Password | Where |
|---|---|---|---|
| Admin | `admin@campus.local` | `Admin@12345` | `/admin` |
| New users | - | - | register at `/register` |

Change the admin credentials before any real deployment. When `S3_BUCKET` is empty the app stores photos in a local volume, so uploads, WebP conversion and the gallery all work with no AWS account.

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

### Development without Docker

This is optional. Start PostgreSQL somewhere, then run the backend and frontend in two terminals.

```powershell
# terminal 1, API on port 3000
cd backend
$env:DB_NAME='lostfound'
$env:DB_USER='postgres'
$env:DB_PASSWORD='<your-password>'
npm ci
npm run dev
```

```powershell
# terminal 2, Vite dev server on port 5173 with /api proxy
cd frontend
npm ci
npm run dev
```

---

## Configuration

Everything lives in `.env`, which is never committed. `.env.example` lists every option with safe placeholders.

| Variable | What it does | Default or example |
|---|---|---|
| `DB_NAME`, `DB_USER`, `DB_PASSWORD` | PostgreSQL database and login | `lostfound`, `lostfound_app`, set your own password |
| `APP_PORT` | Host port for the app container | `8080` locally, `80` on EC2 |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | First admin created on an empty database | `Campus Admin`, `admin@campus.local`, `Admin@12345` |
| `SESSION_HOURS`, `COOKIE_SECURE` | Session lifetime and cookie behaviour | `168`, auto secure on HTTPS |
| `DB_DATA` | Where PostgreSQL keeps its files | `pgdata` volume locally, `/mnt/data/postgres` on EC2 |
| `S3_BUCKET`, `AWS_REGION` | Private bucket for photos. Empty means local uploads | `cse363-photos-<account>`, `us-east-1` |
| `MAX_PHOTOS_PER_ITEM`, `PHOTO_MAX_DIMENSION`, `PHOTO_WEBP_QUALITY` | Photo limits and output quality | `5`, `1600`, `80` |
| `RATE_LIMIT_*` | Per IP limits for API, auth, reports, uploads and changes | `300`, `40`, `30`, `60`, `120` per 15 minutes |
| `TRUST_PROXY`, `SITE_ADDRESS` | Trust Caddy and set the HTTPS hostname | `1`, `<ip-dashed>.sslip.io` |
| `MCP_INTERNAL_TOKEN` | Shared secret between the app and the MCP server | random 64 hex string |
| `MCP_TOKENS` | Comma separated `token:email:role:scope` entries. Scope is `read` or `readwrite` | placeholders in `.env.example` |
| `MCP_URL`, `MCP_AGENT_MAX_STEPS` | Internal MCP URL and tool loop limit | `http://mcp:3001/mcp`, `6` |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL` | Server side Gemini settings for `/agent` | empty uses local planner, `gemini-3.5-flash-lite`, `gemini-flash-latest` |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` | Optional OpenAI compatible fallback when Gemini is empty | empty |

You can generate random secrets with this command.

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## Tests

We have 22 unit tests that use the Node built in test runner.

```powershell
cd backend
npm ci
npm test
```

We also have three end to end shell suites. The stack needs to be running and you need Git Bash or Linux.

```bash
bash scripts/smoke-test.sh http://localhost:8080   # 7 checks: health, register, login, report, read, update, cleanup
bash scripts/photo-test.sh http://localhost:8080   # 10 checks: upload, WebP conversion, limits, delete
bash scripts/auth-test.sh  http://localhost:8080   # 26 checks: accounts, ownership, admin rules
```

There is also an MCP smoke test with 12 checks covering 401 responses, tool schemas, the read and write chain, user isolation and read only rejection.

```bash
node scripts/mcp-smoke-test.mjs https://<host>/mcp <token>
```

The recorded results are in [`evidence/local/`](evidence/local) and [`evidence/aws-final/`](evidence/aws-final). During our final check all 22 unit tests passed and the live AWS run passed the smoke, photo, auth, MCP and Gemini checks.

---

## REST API

Base URL is `http://localhost:8080` locally, `http://<EC2-IP>` on AWS or `https://<host>` with HTTPS. Errors always look like `{"errors":["message"]}`. Public reads need no account. Writes need the `lf_session` cookie.

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/health` | public | App and database health |
| `POST` | `/api/auth/register` | public | Create a normal account and sign in |
| `POST` | `/api/auth/login` | public | Sign in |
| `POST` | `/api/auth/logout` | any | Revoke the current session |
| `GET` | `/api/auth/me` | any | Current user |
| `GET` | `/api/items` | public | List or search items with `search`, `type`, `category` and `status` filters |
| `GET` | `/api/items/:id` | public | One item with owner, phone and all photos |
| `GET` | `/api/items/stats` | public | Totals and newest items |
| `GET` | `/api/items/meta` | public | Allowed values and photo limits |
| `POST` | `/api/items` | signed in | Create a LOST or FOUND report |
| `PUT` | `/api/items/:id` | owner or admin | Edit all fields including status |
| `PATCH` | `/api/items/:id/status` | owner or admin | Change status to `OPEN`, `CLAIMED` or `RETURNED` |
| `DELETE` | `/api/items/:id` | owner or admin | Delete report and stored photos |
| `POST` | `/api/items/:id/photos` | owner or admin | Upload 1 to 5 photos in the `photos` field |
| `DELETE` | `/api/items/:id/photos/:photoId` | owner or admin | Remove one photo from database and storage |
| `GET` | `/api/admin/users` | admin | List accounts with report counts |
| `POST` | `/api/admin/users` | admin | Create an account |
| `PATCH` | `/api/admin/users/:id/role` | admin | Promote or demote an account |
| `PATCH` | `/api/admin/users/:id/password` | admin | Reset a password and revoke that user sessions |
| `DELETE` | `/api/admin/users/:id` | admin | Delete an account and its reports and photos |
| `POST` | `/api/agent/chat` | signed in | One AI assistant chat turn |
| `POST` | `/mcp` | Bearer token | Remote MCP server over Streamable HTTP |
| `GET` | `/mcp/health` | internal | MCP container health |

Example: create a report.

```bash
curl -b cookies.txt -X POST http://localhost:8080/api/items \
  -H "Content-Type: application/json" \
  -d '{"title":"Black backpack","description":"Black Adidas backpack with a laptop inside","category":"Bags & Wallets","type":"LOST","location":"Library, 2nd floor","contact_phone":"+20 100 123 4567","date_reported":"2026-12-14"}'
```

Rate limits are per IP in a 15 minute window and can be changed in `.env`. Defaults are 300 for the API, 40 for auth, 30 for report creation, 60 for photo uploads and 120 for other changes. When a limit is hit the API returns 429 with a `Retry-After` header.

---

## Deploy it on AWS from scratch

The scripts target the **AWS Academy Learner Lab**. The region is `us-east-1` and the instance is Ubuntu 24.04 LTS on `t3.small` with the lab role. Export your Learner Lab CLI credentials in the shell first. You need `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN`. On Windows use Git Bash or WSL.

### 1. Create the network and the EC2 instance

```bash
bash scripts/aws-create-infra.sh
```

The script creates these resources.

- VPC `cse363-vpc` with `10.0.0.0/16`, public subnet `10.0.1.0/24` routed to an Internet Gateway, and private subnet `10.0.2.0/24` with no internet route.
- Security group `cse363-app-sg` with TCP 80 open to the internet, TCP 22 open only to your current public IP as `/32`, and nothing for 5432. The script detects your IP, and you can refresh the rule later with `bash scripts/restrict-ssh.sh`.
- Key pair `cse363-key` saved to `./cse363-key.pem`, which is git ignored.
- Ubuntu 24.04 LTS `t3.small` instance `cse363-server` with `LabInstanceProfile` and user data from `scripts/ec2-bootstrap.sh`. The bootstrap script installs Docker Engine, Compose, Buildx, Git and AWS CLI v2.

The script prints the resource IDs and writes them to `cse363-ids.env`.

### 2. Create the storage

```bash
bash scripts/aws-create-storage.sh
```

This creates a 5 GiB gp3 EBS volume called `cse363-data` in the same availability zone as the instance and attaches it as `/dev/sdf`. It also creates the S3 bucket `cse363-photos-<account-id>` with Block Public Access and versioning turned on. Two versions of a small demo file are uploaded so you can see version history in the console.

### 3. Mount the EBS volume

```bash
scp -i cse363-key.pem scripts/ec2-mount-ebs.sh ubuntu@<PUBLIC_IP>:/tmp/
ssh -i cse363-key.pem ubuntu@<PUBLIC_IP> "sudo bash /tmp/ec2-mount-ebs.sh <VOLUME_ID>"
```

The script formats the blank volume as ext4 and never touches a volume that already has a filesystem. It mounts the volume at `/mnt/data`, adds the UUID entry to `/etc/fstab` and creates `/mnt/data/postgres`. Docker is set up to wait for that mount at boot.

### 4. Upload the app and configure it

Copy the project from your laptop.

```bash
scp -i cse363-key.pem -r . ubuntu@<PUBLIC_IP>:/home/ubuntu/campus-lost-found
```

You can also clone the GitHub repo on the instance instead.

```bash
ssh -i cse363-key.pem ubuntu@<PUBLIC_IP>
git clone <repo-url> /home/ubuntu/campus-lost-found
```

Create the `.env` file on EC2. Never commit this file.

```bash
cd /home/ubuntu/campus-lost-found
cp .env.example .env
nano .env
```

These are the important values on EC2.

```env
DB_NAME=lostfound
DB_USER=lostfound_app
DB_PASSWORD=<strong random password>
APP_PORT=80
DB_DATA=/mnt/data/postgres
S3_BUCKET=cse363-photos-<account-id>
AWS_REGION=us-east-1
TRUST_PROXY=1
SITE_ADDRESS=<ip-with-dashes>.sslip.io
MCP_INTERNAL_TOKEN=<random 64 hex>
MCP_TOKENS=<alice-token>:mcp.alice@campus.local:user:readwrite,<bob-token>:mcp.bob@campus.local:user:readwrite,<readonly-token>:mcp.alice@campus.local:user:read
GEMINI_API_KEY=<your google ai studio key>
GEMINI_MODEL=gemini-3.5-flash-lite
```

Then lock the file down.

```bash
chmod 600 .env
```

### 5. Start the stack

```bash
sudo docker compose -f compose.yaml -f extras/https/compose.https.yaml up -d --build
sudo docker compose -f compose.yaml -f extras/https/compose.https.yaml ps
curl -sS http://localhost/api/health
```

For an HTTP only setup leave out the second compose file.

```bash
sudo docker compose up -d --build
```

Open `http://<PUBLIC_IP>` and, if HTTPS is on, `https://<ip-with-dashes>.sslip.io`. The app container publishes port 80 and Caddy adds port 443. The database stays internal.

### 6. HTTPS bonus

`extras/https/compose.https.yaml` adds a Caddy 2 container that does a few things. It listens on 443 and 443 udp for HTTP/2 and HTTP/3, gets a Let's Encrypt certificate with the TLS ALPN 01 challenge and proxies requests to `app:3000`. It proxies `/mcp` to `mcp:3001` and returns 403 for `/api/internal/*` from the internet. HTTP to HTTPS redirects are turned off so port 80 keeps working directly on the app.

You need port 443 open in the security group and `SITE_ADDRESS=<ip-dashed>.sslip.io` plus `TRUST_PROXY=1` in `.env`. Caddy renews the certificate automatically.

The Learner Lab gives the instance a new public IP after every stop and start. That means the sslip.io hostname changes too. `scripts/demo-start.sh` handles all of that. It starts the instance if needed, waits for health, reads the new IP, updates `SITE_ADDRESS` over SSH with `scripts/ec2-sync-https-address.sh`, reconciles the HTTPS stack so Caddy gets a fresh certificate, and prints the new URLs.

### 7. One command demo start

With Learner Lab credentials exported in your shell, run this.

```bash
bash scripts/demo-start.sh
# READY  http://<NEW_PUBLIC_IP>
# READY  https://<ip-dashed>.sslip.io
```

The containers, Docker service, EBS mount and Caddy all come back on their own. The database and photos stay intact across the stop and start.

On Windows you can also double-click `START-AWS.cmd` in the project root. It reads fresh Learner Lab credentials from your clipboard, starts the instance if it is stopped, opens SSH to your current public IP, updates the sslip.io hostname and Caddy certificate on EC2, waits for both health checks, prints the two READY lines and opens the site in your browser. The first run also installs a small systemd unit on EC2 called `cse363-https-sync.service`. After that, even if you start the instance from the AWS console, the unit refreshes the HTTPS hostname at boot on its own.

### 8. Verify the deployment

```bash
bash scripts/smoke-test.sh  http://<PUBLIC_IP>
bash scripts/photo-test.sh  http://<PUBLIC_IP>
bash scripts/auth-test.sh   http://<PUBLIC_IP>
bash scripts/aws-check.sh | tee ~/aws-check.txt
bash scripts/aws-network-check.sh
bash scripts/ebs-backup-restore-test.sh
node scripts/mcp-smoke-test.mjs https://<host>/mcp <token>
```

The table below lists the other scripts.

| Script | What it does |
|---|---|
| `scripts/ec2-bootstrap.sh` | Installs Docker, Compose, Buildx, Git and AWS CLI v2 on EC2 |
| `scripts/start-aws.ps1` | Windows launcher behind `START-AWS.cmd`: reads clipboard credentials, starts EC2, updates SSH and HTTPS, waits for both health checks and prints the READY links |
| `scripts/restrict-ssh.sh` | Replaces the port 22 rule with your current public IP as `/32` |
| `scripts/ec2-sync-https-address.sh` | Runs on EC2 to refresh `SITE_ADDRESS` and the Caddy certificate after an IP change |
| `scripts/aws-ops-report.sh` | Prints a read only status report for the deployment |
| `scripts/aws-cleanup.sh` | Preview by default, and `--delete` removes everything tagged for the project |
| `scripts/mcp-smoke-test.mjs` | Runs 12 MCP protocol checks covering auth, schemas, isolation and read only rejection |

---

## The live AWS deployment

We recorded this on December 18 and 19, 2026 in the AWS Academy Learner Lab account `658588644010` in `us-east-1`. The public IP changes whenever the lab session stops and starts. The IDs below are from the final verified run in `evidence/aws-final/deployment-ids.env`.

| Resource | Identifier or value |
|---|---|
| VPC | `vpc-065f6fda5aca28451`, `cse363-vpc` with `10.0.0.0/16` |
| Public subnet | `subnet-097b4751313d39969`, `10.0.1.0/24` |
| Private subnet | `subnet-0e03148ceebd8adb8`, `10.0.2.0/24`, no internet route |
| Internet gateway | `igw-04e516e3baffc681a` |
| Route tables | public `rtb-000c002a73233ce57`, private `rtb-0ddd1e466f91a79e6` |
| Security group | `sg-045d24f2cf8494fec`, `cse363-app-sg` |
| EC2 instance | `i-084f5ccf862305fc3`, `cse363-server`, `t3.small`, Ubuntu 24.04.5 LTS |
| EBS data volume | `vol-03b495906a536b59a`, `cse363-data` 5 GiB gp3 ext4 at `/mnt/data` |
| Snapshot | `snap-061fc8d1a7ebb7e9d` |
| S3 bucket | `cse363-photos-658588644010`, private and versioned |
| URLs when we captured evidence | `http://44.222.174.2` and `https://44-222-174-2.sslip.io` |
| Admin login | `admin@campus.local` and `Admin@12345` with synthetic demo data only |

What we verified during that run.

- Persistence. We recreated the containers and stopped and started EC2. The same items, accounts and photos came back. PostgreSQL files lived on `/mnt/data` on EBS, and photos were in S3.
- Snapshot restore. `scripts/ebs-backup-restore-test.sh` snapshotted the live volume, created a new volume from the snapshot, mounted it at `/mnt/restore`, compared the PostgreSQL rows and ended with `RESTORE TEST: PASS`.
- IAM least privilege. The instance uses `LabInstanceProfile`. An attempt to create an IAM user with those credentials returned `AccessDenied`. The output is in `evidence/aws-final/iam-denied-test.txt`.
- Network restrictions. Port 22 accepted connections only from the owner `/32`. Port 80 was public. PostgreSQL was never exposed and the private subnet had no internet route.
- MCP and Gemini. The MCP smoke test passed 12 out of 12 checks against the live HTTPS endpoint. The `/agent` chat created, listed and updated a report through the live tools. The Gemini key did not appear in the frontend bundle, logs or Git. See `evidence/aws-final/mcp-live.txt`, `gemini-live.txt` and `no-voice-live.txt`.
- HTTPS. We got a valid Let's Encrypt certificate on 443 while port 80 stayed online. See `evidence/aws-final/https-live.txt`.

All raw outputs are in [`evidence/aws-final/`](evidence/aws-final). The final report is [`docs/Technical_Report.pdf`](docs/Technical_Report.pdf).

---

## Bonus work: HTTPS, AI assistant and remote MCP

### Remote MCP server

The MCP server lives in `mcp-server/src/server.js`. It is a Node 22 service using the official `@modelcontextprotocol/sdk` over Streamable HTTP at `/mcp`. Every request needs `Authorization: Bearer <token>`. Tokens map to real app accounts through `MCP_TOKENS` in the format `token:email:role:scope`, where scope is `readwrite` or `read`.

| Tool | Type | Scope | Input schema | What it does |
|---|---|---|---|---|
| `search_items` | read | read or readwrite | optional `query` (text, max 100), `type` (`LOST` or `FOUND`), `category` (one of the 8 app categories), `status`, `limit` (1 to 20, default 10) | Search the public board and return summary rows |
| `get_item` | read | read or readwrite | required `id` (positive integer) | Fetch one report with full details, owner, phone and photo metadata |
| `list_my_items` | read, user scoped | read or readwrite | optional `status`, `limit` (1 to 50, default 20) | List only reports owned by the token user |
| `create_item` | write | readwrite only | required `title` (1 to 100), `description` (1 to 1000), `type`, `category`, `location` (1 to 120), `contact_phone` (7 to 30); optional `date_reported` (`YYYY-MM-DD`, default today) | Create a LOST or FOUND report as the mapped user |
| `update_item_status` | write | readwrite only | required `id`, `status` (`OPEN`, `CLAIMED` or `RETURNED`) | Update the status of your own report, or any report for admins |

The full live `tools/list` response with descriptions, typed JSON schemas and `readOnlyHint` annotations is saved in `evidence/aws-final/tools-list-2026-12-20.json`.

How we secure it.

- A missing or invalid token returns HTTP 401 with a `WWW-Authenticate: Bearer` header.
- The owner always comes from the token and never from tool arguments.
- A read only token gets an error if it tries to write.
- The MCP server never touches PostgreSQL. It calls the app REST API and the protected internal API with `MCP_INTERNAL_TOKEN`.
- Caddy blocks `/api/internal/*` from the internet with 403, and the app also requires the shared secret.
- Logs record the tool name, caller email, role, scope and status. Tokens and passwords are never logged.

How to connect a client.

**Claude custom connector.** Open Plugins (or Settings) and choose Add, then Add custom connector. Enter `https://<host>/mcp` as the Server URL and continue. Give it a name such as Campus Lost & Found. For Sign-in method choose **API key** and paste a readwrite token from `MCP_TOKENS`; the Send as setting shows `Authorization: Bearer`, so Claude sends the standard bearer header on every request (the connector form blocks `Authorization` under extra headers and tells you to use API key for that). Click Add. Then in a chat open Add files, connectors and more, go to Plugins, open Connectors, tick Campus Lost & Found, and ask a question that uses the tools. The first tool call asks for permission; choose Allow once or Always allow. A free Claude account can hold one custom connector. The `<host>` part changes after every EC2 stop and start, so update the connector URL to the new `https://<ip-dashed>.sslip.io/mcp` host printed by `scripts/demo-start.sh` or `START-AWS.cmd`.

**Codex.** Add this to `~/.codex/config.toml`.

```toml
[mcp_servers.campus_lost_found]
url = "https://<host>/mcp"
bearer_token_env_var = "MY_PROJECT_MCP_TOKEN"
```

Export the token in the environment instead of writing it in the file.

**OpenCode.**

```bash
opencode mcp add campus_lost_found \
  --url https://<host>/mcp \
  --header "Authorization=Bearer <token>"
opencode mcp list
```

**In app assistant.** Sign in as a user listed in `MCP_TOKENS` and open `/agent`. Try a prompt like this one.

> Create a FOUND report for "Blue backpack" in category Bags & Wallets, found at Main Library, contact phone 01012345678. Then list my items and update its status to RETURNED.

The page shows each tool call and its result. The backend uses Google Gemini native function calling with `GEMINI_MODEL=gemini-3.5-flash-lite` and falls back to `gemini-flash-latest` on a 404. It keeps the last 12 messages of history, retries twice on 429 or 503 or timeout, and then uses a local planner over the same live tools. That way a task can still finish when the free tier quota runs out. The assistant is typed chat only because we removed voice input to keep the page simple. `GEMINI_API_KEY` stays in the server `.env` and never reaches the browser, logs or Git.

**Live verification on 20 December 2026.** After the EC2 instance was restarted with a new public IP, the HTTPS host was refreshed and the same server passed all checks over `https://98-92-97-80.sslip.io/mcp`:

- `scripts/mcp-smoke-test.mjs`: 12/12 checks (missing and invalid token return 401, 5 typed tools, read and write chain, per-user isolation, read-only token rejection).
- App AI agent: a single prompt created item 13, listed the user's items, and updated the status to CLAIMED through three chained tool calls (`create_item`, `list_my_items`, `update_item_status`).
- Claude custom connector: enabled in chat and used `search_items` then `get_item` to answer a real question about item 12, including its title, location and phone.
- OpenCode 2.5.1: `opencode mcp list` reports `campus_lost_found` connected to the same URL, and `opencode run` called `tools.campus_lost_found.search_items` live and returned item 12 (title, status RETURNED).
- `GET /api/internal/mcp/my-items` from the internet returns 403; the MCP server logs show tool calls and auth rejections without tokens.

The full transcript is in `evidence/aws-final/mcp-bonus-live-2026-12-20.txt` and `evidence/aws-final/opencode-live-2026-12-20.txt` with screenshots `07-live-ai-agent-tool-calls.png` and `08-claude-custom-connector-live.png`.

### Bonus demo video checklist

The bonus brief asks the demo video to show four things with tokens hidden. A short run of show:

1. **App AI agent multi-step task.** Sign in at `/agent` as a user mapped in `MCP_TOKENS` (for example `mcp.alice@campus.local`), send the create, list, update prompt, and let the page show the three tool calls and the final answer.
2. **Claude custom connector.** Show the connector enabled in Add files, connectors and more, then ask Claude to search the board and fetch the first report. Do not open the connector settings while the API key field is on screen.
3. **Codex or OpenCode.** Show `opencode mcp list` with `campus_lost_found connected` and run a prompt that calls `search_items` (or show the Codex `/mcp` output if Codex is installed). OpenCode 2.5.1 was used here as the approved alternative because Codex is not installed.
4. **Rejected request.** Run a POST to `/mcp` with no token and show the HTTP 401 response. On PowerShell, save the JSON body in a file first because inline quotes get mangled:

```powershell
'{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | Set-Content -Encoding ASCII mcp-request.json
curl.exe -i -X POST https://<host>/mcp -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" --data-binary "@mcp-request.json"
# HTTP/1.1 401 Unauthorized, WWW-Authenticate: Bearer, JSON error -32001
```

Remember to hide `.env`, `opencode.json`, connector keys and Bearer tokens while recording, and use the new hostname printed by `START-AWS.cmd` or `scripts/demo-start.sh` after any EC2 stop and start.

---

## Security notes

- `.env`, `*.pem` and `*.key` are git ignored and excluded from the Docker build context. `.env.example` has placeholders only.
- No AWS credentials live in code, images or `.env`. On EC2 the AWS SDK uses the instance profile.
- The S3 bucket is private. Browsers get presigned URLs that expire after 5 minutes. Locally photos are served read only from `/media`.
- PostgreSQL listens only inside the Compose network and is not reachable from the host or the internet.
- Passwords use `crypto.scrypt` with a fresh salt. Session tokens are stored as SHA-256 hashes and sent in an `HttpOnly` `SameSite=Lax` cookie that becomes `Secure` on HTTPS.
- Public registration always creates a normal `user`. Only admins can promote accounts or reset passwords. Admins cannot demote or delete themselves and the last admin cannot be removed.
- Rate limiting and CSP security headers are applied on every route.
- We only used synthetic test data. Replace the default admin credentials and every placeholder secret before any real deployment.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `failed to connect to the docker API ... dockerDesktopLinuxEngine` | Start Docker Desktop and wait for the engine to be ready |
| `DB_NAME is not set - copy .env.example to .env` | Create `.env` from the example |
| Port 8080 is already in use | Change `APP_PORT` in `.env` to something else like `8081` |
| `app` container stays unhealthy | Run `docker compose logs app`. It is usually a wrong database password. If you changed `DB_PASSWORD` after the first start the old volume still has the old password, so restore it or reset with `docker compose down -v` |
| `npm ci` fails during the image build | Likely a network hiccup. Run `docker compose build` again |
| `https://<old-ip>.sslip.io` stops working after a stop and start | The Learner Lab IP changed. Run `bash scripts/demo-start.sh` to refresh the sslip.io hostname and certificate |
| 401 Unauthorized from `/mcp` | The header must be exactly `Authorization: Bearer <token>` and the token must exist in `MCP_TOKENS` |
| Agent says no read or write token is mapped | Add the signed in account email to a `readwrite` entry in `MCP_TOKENS` and restart the app |
| Claude, Codex or OpenCode cannot connect after a restart | Update the client URL to the new `<ip-dashed>.sslip.io` host printed by `demo-start.sh` |

---

## Teardown and cost

Local cleanup:

```powershell
docker compose down        # keep data
docker compose down -v     # also delete data, irreversible
```

AWS cleanup. Run this from CloudShell or any machine with lab credentials. The EC2 instance deletes itself, so do not run it on the instance.

```bash
bash scripts/aws-cleanup.sh              # read only preview
bash scripts/aws-cleanup.sh --delete     # type cse363 to confirm
```

The cleanup removes the EC2 instance, EBS volumes, snapshots, the S3 bucket and all its versions, the security group, subnets, route tables, internet gateway and VPC tagged `Project=cse363`. Delete your local `cse363-key.pem` afterwards.

While the deployment is up, `t3.small` is the main cost. The 5 GiB gp3 volume costs around $0.40 per month and S3 storage for a few demo photos costs cents. Stop or delete resources after grading.

---

## Evidence

Everything in `evidence/` is real output from the project, not hand written samples.

| File or folder | What it contains |
|---|---|
| `evidence/local/` | Unit and shell test outputs, Docker build and start, security headers, rate limits, persistence after `down` and `up`, failure drills and the secrets scan |
| `evidence/aws-final/` | The final EC2 run: `aws-check.txt`, `aws-network-check.txt`, `aws-ops-report.txt`, `ebs-mount-ec2.txt`, `snapshot-restore-aws.txt`, `stop-start-ec2.txt`, `ec2-runtime-persistence.txt`, `iam-denied-test.txt`, `sg-ssh-restrict.txt`, `smoke-test-aws.txt`, `photo-test-aws.txt`, `failure-drills-aws.txt`, `https-live.txt`, `mcp-live.txt`, `gemini-live.txt`, `no-voice-live.txt`, `cleanup-preview.txt`, plus the fresh 20 December bonus evidence: `mcp-bonus-live-2026-12-20.txt`, `agent-live-2026-12-20.txt`, `opencode-live-2026-12-20.txt`, `tools-list-2026-12-20.json`, `mcp-logs-2026-12-20.txt` |
| `evidence/aws/` and `evidence/aws-c/` | Earlier deployment and checkpoint runs kept for history |
| `evidence/image-comparison.txt` | Single stage and multi stage Docker image size comparison |
| `evidence/local-clean-deploy.txt` | A clean local rebuild from scratch |
| `docs/Technical_Report.pdf` | Final report with architecture decisions, security, IAM, cost and testing |
| `docs/screenshots/` | Five PNG screenshots of the running app |

---

## Team

**CSE363 Cloud Computing, Alamein International University**

| # | Name | Student ID |
|---|---|---:|
| 1 | Sohaib Ahmed Yahya | 23101408 |
| 2 | Youssef Mohamed Ghait | 23101516 |
| 3 | Abdelrahman Mohamed Ibrahim | 23101417 |
| 4 | Abdelrahman Ibrahim Abdelbary | 23101411 |
| 5 | Mohamed Raafat Hassan | 23100181 |
| 6 | Yehia Mohamed Gaber | 23101609 |

<div align="center">

Built with React, Node.js, PostgreSQL, Docker and AWS.

</div>
