# Deploying CrowdChess to AWS Lightsail

One Lightsail instance runs the whole stack with Docker Compose: Postgres, Redis, the API, nginx (the web app) and
[Caddy](https://caddyserver.com) in front. Caddy is the only thing reachable from the internet. It gets and renews the
HTTPS certificate for **crowdchess.himanshusb.in** and lets a request through only with the gate cookie. Visitors get that
cookie by entering a shared username and password once on a small sign-in page (`/gate`); it lasts 30 days.

```
browser ──HTTPS──▶ Caddy (80/443, gate cookie check) ──▶ nginx (web app, /api, /ws) ──▶ API ──▶ Postgres, Redis
                                                                                 └──▶ Lichess, Google/YouTube (outgoing)
```

- **Files:** `docker-compose.prod.yml` (the production overrides), `infra/docker/Caddyfile`, `.env.prod.example`, `infra/deploy/prod.sh` (Compose with those files) and `infra/deploy/backup.sh`.
- **Time:** about an hour the first time, most of it waiting for DNS and the first build.

## 1. Before you start

- **Push the code.** The server clones it from GitHub, so push `master` to `origin` first.
- **Gather these values:**
  - The Lichess **bot** account's API token (scope `bot:play`).
  - The Google OAuth client id and secret you already use. The same client works for production.
  - A gate password to share with the judges: at least 12 characters.
- **Commands below:** they run on your laptop or on the server, as noted. `ubuntu` is the default user on Lightsail's Ubuntu image.

## 2. Create the instance (Lightsail console)

1. **Create instance:**
   - **Region:** Mumbai (`ap-south-1`).
   - **Platform:** Linux/Unix. **Blueprint:** *OS Only → Ubuntu 24.04 LTS*.
   - **SSH key:** keep the default key pair and download it, or upload your own public key.
   - **Plan:** the **2 GB RAM / 2 vCPU** plan (dual-stack, with a public IPv4). Lightsail lists it at $12/month; check the price shown for Mumbai.
   - **Name:** `crowdchess`.
2. **Networking → Create static IP:** attach it to `crowdchess`. It's free while attached. Note the address; it's `<STATIC_IP>` below.
3. **Instance → Networking → IPv4 firewall:**
   - Keep **SSH (22)**. Better: restrict it to your own IP address.
   - Add **HTTP (80)** and **HTTPS (443)**.
   - Delete any other rules.
   - Do the same under IPv6 if it is listed, or remove its rules.

Lightsail bills an instance **while it exists, even when stopped**. To stop paying, take a snapshot and delete the instance (section 9).

## 3. Point the subdomain at it (Hostinger)

1. Hostinger → **Domains → himanshusb.in → DNS / Nameservers → DNS records**.
2. Add an **A** record:
   - Name: `crowdchess`
   - Points to: `<STATIC_IP>`
   - TTL: `300`
3. Don't add an AAAA record. The instance's IPv6 address isn't static.
4. Check from your laptop. Wait until it prints the static IP (usually a few minutes):
   ```bash
   dig +short crowdchess.himanshusb.in
   ```

Caddy can only get the certificate once this resolves and ports 80/443 are open.

## 4. Prepare the server (SSH)

```bash
ssh -i <key>.pem ubuntu@<STATIC_IP>
```

**Swap.** The 2 GB plan needs extra headroom while it builds the images.

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-swappiness.conf && sudo sysctl --system >/dev/null
free -h        # Swap: 2.0Gi
```

**Docker** with the Compose plugin. The overrides need Compose 2.24 or later.

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu
exit           # log out and back in so the group applies
```

```bash
ssh -i <key>.pem ubuntu@<STATIC_IP>
docker compose version     # v2.24 or later
```

Ubuntu installs security updates on its own (`unattended-upgrades`). Leave that on.

## 5. Get the code

The repository is private, so give the server a read-only **deploy key**:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/crowdchess_deploy -N '' -C 'crowdchess lightsail'
cat ~/.ssh/crowdchess_deploy.pub
```

1. In GitHub, open the repo → **Settings → Deploy keys → Add deploy key**, paste the key, and leave *write access* off.
2. Then clone:

```bash
cat >> ~/.ssh/config <<'EOF'
Host github.com
  IdentityFile ~/.ssh/crowdchess_deploy
EOF
git clone git@github.com:himanshuc3/crowdchess.git ~/crowdchess
cd ~/crowdchess
```

## 6. Configure: `.env.prod`

```bash
cp .env.prod.example .env.prod
chmod 600 .env.prod
```

Fill in `.env.prod`, for example with `nano .env.prod`. Every value must be set; the API refuses to start and names
anything missing.

| Setting | Value |
| --- | --- |
| `SITE_DOMAIN`, `GATE_USER`, `CORS_ORIGINS`, the four `*_REDIRECT_URI` | already filled in for `crowdchess.himanshusb.in` and `mikhail_tal` |
| `GATE_PASSWORD` | the password you share with the judges, 12+ characters (e.g. `openssl rand -base64 18`) |
| `JWT_SECRET`, `ENCRYPTION_KEY` | each from `openssl rand -hex 32` |
| `POSTGRES_PASSWORD` | `openssl rand -hex 24`. Set it **before the first start**: Postgres keeps the password it was created with. |
| `LICHESS_BOT_TOKEN` | the bot account's token |
| `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` | your Google OAuth client |

`.env.prod` is git-ignored. Keep a copy somewhere safe, such as a password manager. Losing `ENCRYPTION_KEY` means every streamer has to connect YouTube again.

## 7. Google Cloud: allow the production address

Use the same project and OAuth client you use for development.

1. **APIs & Services → Credentials → your OAuth client → Authorized redirect URIs.** Add:
   - `https://crowdchess.himanshusb.in/oauth/google`
   - `https://crowdchess.himanshusb.in/oauth/youtube`

   Keep the `http://localhost:3000/...` ones for development.
2. **OAuth consent screen → Branding → Authorized domains.** Add `himanshusb.in` if the console asks for it.
3. **OAuth consent screen → Audience → Test users.** The app stays in *Testing*, so only listed Google accounts can sign in (up to 100). Add:
   - your account, the one that owns the YouTube channel;
   - any judge who should sign in themselves.

   In Testing mode a user's YouTube access lapses after 7 days. Signing in again renews it.
4. **Quota.** Development and production share the project's YouTube quota. Avoid long local test streams on judging days.

Lichess needs no setup: verification uses `LICHESS_REDIRECT_URI` from `.env.prod`.

## 8. Start it

```bash
cd ~/crowdchess
./infra/deploy/prod.sh up -d --build     # the first build takes several minutes on this plan
./infra/deploy/prod.sh ps                # postgres, redis, api, web "healthy"; caddy "Up"
./infra/deploy/prod.sh logs caddy | grep -i certificate   # "certificate obtained successfully"
```

If the API keeps restarting, read why:

```bash
./infra/deploy/prod.sh logs api | tail -30   # e.g. "JWT_SECRET is required in production"
```

**Smoke test** in a browser at <https://crowdchess.himanshusb.in>:

1. The CrowdChess gate page asks for a username and password. Enter `mikhail_tal` and the gate password. You won't be asked again in this browser for 30 days.
2. **Continue with Google** takes you through Google and back to *Your sessions*, with your name in the header.
3. **Start a new session → Verify with Lichess** with your streamer account (not the bot). Setup then shows `Account: <you>`.
4. The channel is listed. Pick the live stream, configure, then **Create and start**. The dashboard says to challenge the bot.
5. Challenge the bot on Lichess from your verified account. The board appears and the badge says *Live*.
6. Make a move. A chat message such as `e5` from another account shows up as a proposal, and the bot plays the chosen move.

## 9. Running it

| Task | Command (in `~/crowdchess`) |
| --- | --- |
| Status | `./infra/deploy/prod.sh ps` |
| Logs | `./infra/deploy/prod.sh logs -f api` (or `caddy`, `web`) |
| Deploy new code | `git pull && ./infra/deploy/prod.sh up -d --build && docker image prune -f` |
| Change a setting | edit `.env.prod`, then `./infra/deploy/prod.sh up -d` (recreates only what changed) |
| Change the gate password | edit `GATE_PASSWORD`, then `./infra/deploy/prod.sh up -d api` (everyone must enter the new one) |
| Restart one service | `./infra/deploy/prod.sh restart api` |
| Stop everything | `./infra/deploy/prod.sh stop` (the instance is still billed) |

Database migrations run by themselves every time the API starts.

**Backups.** Run one nightly `pg_dump`, keeping 14:

```bash
mkdir -p ~/crowdchess-backups
crontab -e
# add:
15 3 * * * /home/ubuntu/crowdchess/infra/deploy/backup.sh >> /home/ubuntu/crowdchess-backups/backup.log 2>&1
```

- **Restore:** `gunzip -c ~/crowdchess-backups/<file>.sql.gz | ./infra/deploy/prod.sh exec -T postgres psql -U crowdchess -d crowdchess`
- **Off-server copy:** backups on the instance don't survive losing it. Copy them now and then with `scp`, and/or turn on **Lightsail automatic snapshots** for the instance (Snapshots tab; billed per GB stored).

**Rotating secrets:**
- `JWT_SECRET`: signs everyone out.
- `ENCRYPTION_KEY`: makes stored YouTube connections unreadable, so streamers must sign in again.
- `POSTGRES_PASSWORD`: change it inside Postgres too (`ALTER USER crowdchess PASSWORD '…'`), or it won't match.

**When you're done (after ~6 months):** take a snapshot if you want to keep it, then delete the instance and release the static IP. A static IP that isn't attached is billed.

## 10. What's protected, and how

- **Password gate:** for every request Caddy asks the API whether the visitor has a valid gate cookie.
  - **Without it:** pages redirect to `/gate`, and API calls get a 401.
  - **Signing in at `/gate`:** the right username and password give a signed, HttpOnly, Secure cookie for 30 days. Changing the password ends all of them.
  - **Guessing:** wrong attempts are limited to 20 a minute per address and audited.
  - **The one exception:** `/ws` (live updates) isn't checked by the gate. It needs a signed-in session, which only Google sign-in behind the gate gives, and it refuses pages from other sites (close code 4403).
- **Production checks:**
  - The API refuses to start without its secrets.
  - The session cookie is `Secure`, HttpOnly and SameSite=Lax.
  - The development sign-in is off.
  - HSTS is on.
- **Network:** only ports 80 and 443 are open (plus SSH). Postgres, Redis, the API and nginx are not published.
- **Client addresses:** the API trusts two proxy hops (Caddy, then nginx), so rate limits see each visitor's real address.

## 11. Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Caddy logs "challenge failed" / no certificate | DNS doesn't point at the static IP yet, or port 80/443 is closed in the Lightsail firewall. Fix, then `./infra/deploy/prod.sh restart caddy`. Repeated failures can hit Let's Encrypt's rate limit for an hour. |
| The gate page keeps saying the password doesn't match | `GATE_USER`/`GATE_PASSWORD` in `.env.prod` differ from what you type. After editing, run `./infra/deploy/prod.sh up -d api` |
| Every page answers 503 "site password is not configured" | `GATE_PASSWORD` is empty in `.env.prod` |
| API restarting | a required setting is missing or too short; `logs api` names it |
| Google: `redirect_uri_mismatch` | the `https://crowdchess.himanshusb.in/oauth/...` URIs aren't on the OAuth client (section 7) |
| Google: "access blocked" / app not verified | the Google account isn't a test user on the consent screen |
| Lichess challenge declined | it came from an account other than the one verified in setup |
| Build killed / very slow | swap isn't on (`free -h`); see section 4 |
| Out of disk | `docker image prune -f` and `docker builder prune -f` |
