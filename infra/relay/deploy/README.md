# Microcode relay on a single VM

This folder runs the T3 Connect relay (`infra/relay`) as a plain Node.js service instead of a
Cloudflare Worker. The target is one small Ubuntu 24.04 VM, such as a 2 GB AWS Lightsail
instance, running:

- Node 26, which runs the bundled `relay.mjs` under systemd (`microcode-relay.service`)
- Postgres 16 on the same VM, which holds all relay data
- Caddy, which terminates TLS for the relay and serves the hosted web app and release files

The relay's own code is unchanged. The Node entry point lives in `infra/relay/src/node/`. It
swaps the Worker-only parts for Node versions.

| Worker binding                     | Node version                                                          |
| ---------------------------------- | --------------------------------------------------------------------- |
| Hyperdrive / PlanetScale           | Postgres from `DATABASE_URL`, with migrations applied at boot         |
| Cloudflare Queues                  | In-process queues with the same batch, retry and ack rules            |
| Hook inbox Durable Object          | One SQLite file per endpoint under `RELAY_DATA_DIR/hook-inbox/`       |
| Rate limit bindings                | In-memory fixed-window limiters with the same limits                  |
| Cron triggers                      | In-process timers on the same schedules (1 min and 5 min, wall clock) |
| Tunnel and DNS bindings            | Cloudflare API token for your own account and zone                    |
| Cloudflare Email                   | Logged only (subject line), nothing sent                              |
| Axiom tracing and mobile telemetry | Off. `/v1/mobile/observe/...` answers 204 and drops the data          |
| FCM (Android push)                 | Not wired                                                             |

Limits that follow from this:

- **Run one instance only.** Queues, rate limits and inbox alarms live in one process.
- Queued push deliveries and tunnel releases that have not run yet are lost on restart. Push is
  best effort, and the reaper cron cleans up tunnels it missed.
- The PlanetScale health sample from the Worker cron is left out.

## Build and deploy

From the repo, with Vite+ on `PATH` (`. ~/.config/vite-plus/env`):

```sh
cd infra/relay
vp run build:node        # writes dist-node/relay.mjs, its source map and migrations/
node dist-node/relay.mjs --help
```

`relay.mjs` is a single ESM file with every dependency bundled, so the VM needs only Node. It
was tested with Node 26.14. It reads its settings only from environment variables (see
`relay.env.example`).

| Command                  | What it does                                                      |
| ------------------------ | ----------------------------------------------------------------- |
| `node relay.mjs`         | Runs migrations (unless `RELAY_MIGRATE_ON_BOOT=false`) and serves |
| `node relay.mjs migrate` | Applies pending migrations, then exits                            |
| `node relay.mjs keygen`  | Prints a fresh signing key pair and job secret for `relay.env`    |

`deploy.sh` builds the bundle, copies it to the VM over ssh, restarts the service and waits for
`/health`. It uses the ssh host alias `microcode-relay` by default, so add one to
`~/.ssh/config`:

```sshconfig
Host microcode-relay
  HostName <static IP of the VM>
  User ubuntu
  IdentityFile ~/.ssh/<lightsail key>.pem
```

```sh
infra/relay/deploy/deploy.sh --with-config   # first time: also installs the unit and Caddyfile
infra/relay/deploy/deploy.sh                 # later deploys
infra/relay/deploy/deploy.sh --skip-build    # ship the current dist-node/ as is
```

## First-time VM setup

### 1. Instance, address and DNS

1. Create an Ubuntu 24.04 Lightsail instance (2 GB is enough) and attach a static IP.
2. Under the instance's networking tab, allow TCP 22, 80 and 443 only.
3. In Cloudflare DNS for `yangm.tech`, add A records for `relay.microcode` and `app.microcode`
   pointing at the static IP. Set them to **DNS only** (grey cloud), so that Caddy can get its own
   certificates and WebSockets reach the relay directly.

### 2. Packages

```sh
sudo apt-get update && sudo apt-get -y upgrade

# Node 26
curl -fsSL https://deb.nodesource.com/setup_26.x | sudo -E bash -
sudo apt-get install -y nodejs

# Postgres 16 (Ubuntu 24.04's default) and rsync for deploy.sh
sudo apt-get install -y postgresql rsync

# Caddy (official apt repository)
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
  | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
  | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy
```

The unit runs `/usr/bin/node`. Check that `node --version` prints v26.

### 3. Service user, folders and database

```sh
sudo useradd --system --home /nonexistent --shell /usr/sbin/nologin microcode-relay
sudo install -d -o root -g root -m 0755 /opt/microcode-relay
sudo install -d -o root -g microcode-relay -m 0750 /etc/microcode-relay
sudo install -d -o caddy -g caddy -m 0755 /srv/microcode/web /srv/microcode/releases

DB_PASSWORD="$(openssl rand -hex 24)"
sudo -u postgres psql -v ON_ERROR_STOP=1 \
  -c "CREATE ROLE microcode_relay LOGIN PASSWORD '$DB_PASSWORD'" \
  -c "CREATE DATABASE microcode_relay OWNER microcode_relay"
echo "DATABASE_URL=postgres://microcode_relay:$DB_PASSWORD@127.0.0.1:5432/microcode_relay"
```

Postgres listens only on localhost by default. Leave it that way.

### 4. Configuration

1. Run `deploy.sh --with-config` once. The service will fail to start because it has no settings
   yet, which is expected.
2. Copy `relay.env.example` to `/etc/microcode-relay/relay.env` and fill it in:

   ```sh
   sudo cp /opt/microcode-relay/relay.env.example /etc/microcode-relay/relay.env
   sudo chown root:microcode-relay /etc/microcode-relay/relay.env
   sudo chmod 0640 /etc/microcode-relay/relay.env
   node /opt/microcode-relay/relay.mjs keygen   # paste its three lines into relay.env
   sudoedit /etc/microcode-relay/relay.env
   ```

   Generate the keys once and keep them. Rotating `RELAY_CLOUD_MINT_*` invalidates every
   environment credential the relay has issued.

3. Start the relay and follow its log:

   ```sh
   sudo systemctl restart microcode-relay
   journalctl -u microcode-relay -f
   curl -fsS https://relay.microcode.yangm.tech/health
   ```

### 5. Clerk

Use your own Clerk application, with a production instance for real use. Development keys work
but limit sign-ups and show a banner.

1. Put the publishable and secret keys in `relay.env` as `CLERK_PUBLISHABLE_KEY` and
   `CLERK_SECRET_KEY`.
2. Create a JWT template named `t3-relay` with claims `{ "aud": "t3-code-relay" }`. That value
   must match `CLERK_JWT_AUDIENCE`, which defaults to `t3-code-relay`. Clients use
   `T3CODE_CLERK_JWT_TEMPLATE=t3-relay`.
3. Optional: add a webhook endpoint at `https://relay.microcode.yangm.tech/v1/webhooks/clerk` for
   `user.deleted`, and set its signing secret as `CLERK_WEBHOOK_SIGNING_SECRET`. Without the
   secret, that route answers 404.

See `docs/operations/02_connect-setup.md` for the client-side Clerk settings.

### 6. Push notifications (APNs)

Bot notifications, thread alerts and Live Activities all need this key.

1. In the Apple Developer portal, open Certificates, Identifiers & Profiles > Keys and create a key
   with **Apple Push Notifications service (APNs)** enabled for both sandbox and production. Note
   its key ID and your team ID. Apple lets you download the `.p8` file only once.
2. Install it on the VM so that only root and the relay can read it:

   ```sh
   scp AuthKey_XXXXXXXXXX.p8 microcode-relay:
   ssh -t microcode-relay
   # The relay reads the key itself, unlike relay.env, so it must be able to open the folder.
   sudo install -d -o root -g microcode-relay -m 0750 /etc/microcode-relay
   sudo install -o root -g microcode-relay -m 0640 ~/AuthKey_XXXXXXXXXX.p8 /etc/microcode-relay/
   shred -u ~/AuthKey_XXXXXXXXXX.p8
   ```

3. Run `sudoedit /etc/microcode-relay/relay.env` and set:

   ```sh
   APNS_ENABLED=true
   APNS_TEAM_ID=XXXXXXXXXX
   APNS_KEY_ID=XXXXXXXXXX
   APNS_PRIVATE_KEY_FILE=/etc/microcode-relay/AuthKey_XXXXXXXXXX.p8
   ```

4. Restart and check that the startup line says `apns=production`, not `apns=disabled`:

   ```sh
   sudo systemctl restart microcode-relay
   journalctl -u microcode-relay -n 50 | grep "Relay listening"
   ```

`APNS_ENABLED` defaults to `true`; `false` turns push off even when the key is set. With it on,
setting only some of the other three stops the relay at startup.

`APNS_BUNDLE_ID` defaults to `com.spacefarers.microcode`. `APNS_ENVIRONMENT` defaults to
`production`; use `sandbox` for development builds (Xcode or an EAS development profile). Any
other value stops the relay at startup. A phone that reported its own bundle ID and environment
when it registered gets pushes for those instead.

When these settings are absent, the relay runs with push turned off. APNs needs HTTP/2, so the
relay uses an HTTP/2 client for Apple's hosts only.

### 7. Managed tunnels (Cloudflare)

Managed tunnels let a desktop expose its server at a public HTTPS hostname without opening ports.
The relay creates the tunnel and its DNS record in **your** Cloudflare account.

1. Create an API token (My Profile > API Tokens > Create custom token) with:
   - **Account > Cloudflare Tunnel > Edit**, for your account
   - **Zone > DNS > Edit**, for zone `yangm.tech` only
2. Set `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` (or `CLOUDFLARE_API_TOKEN_FILE`),
   `CLOUDFLARE_ZONE_ID` and `CLOUDFLARE_ZONE_NAME=yangm.tech`.

Hostnames look like `microcode-<16 hex>.yangm.tech`. `RELAY_TUNNEL_NAMESPACE` (default
`microcode`) sets the prefix, and `RELAY_TUNNEL_BASE_DOMAIN` defaults to the zone. Keep the base
domain at the zone apex: Cloudflare's free Universal SSL covers `*.yangm.tech`, but not
`*.microcode.yangm.tech`, which would need Advanced Certificate Manager. The relay logs a
warning if the base domain is deeper than the zone.

Leave all of these unset to run without managed tunnels. Setting only some of them stops the
relay at startup with an error naming the missing variables.

Tunnel cleanup modes (`RELAY_TUNNEL_CLEANUP_MODE`, `RELAY_LEGACY_TUNNEL_CLEANUP_MODE`) default to
`off`. Try `dry-run` and read the log before choosing `enabled`.

### 8. Web app and release files

Caddy serves `app.microcode.yangm.tech` from `/srv/microcode/web` with a single-page-app
fallback, and `/releases/*` from `/srv/microcode/releases`.

- Hashed files under `/assets/` are cached for a year.
- HTML, the manifest and update feeds (`*.yml`, `*.json`) are not cached.
- Other release files are cached for an hour.
- Error responses are never cached.

Upload a web build with something like
`rsync -a --delete apps/web/dist/ microcode-relay:/srv/microcode/web/`, adjusting ownership as
needed. Caddy needs no reload for new files.

## Operations

- **Logs:** `journalctl -u microcode-relay` holds the relay log (logfmt; set `RELAY_LOG_LEVEL`).
  `/var/log/caddy/relay.log` and `/var/log/caddy/app.log` hold the access logs. The relay log
  replaces webhook URL tokens with `redacted`, and Caddy redacts `Authorization` headers.
- **Health:** `curl -fsS http://127.0.0.1:8787/health` on the VM, or the public URL.
- **Restart:** `sudo systemctl restart microcode-relay`. Restarts lose queued work that has not
  run yet (see above). Webhook inboxes survive, because they are stored on disk.
- **Migrations** run at boot. To run them separately, set `RELAY_MIGRATE_ON_BOOT=false` and run:

  ```sh
  sudo -u microcode-relay sh -c 'set -a; . /etc/microcode-relay/relay.env; node /opt/microcode-relay/relay.mjs migrate'
  ```

- **Backups:** Postgres is the only state that matters.

  ```sh
  sudo -u postgres pg_dump -Fc microcode_relay > microcode_relay-$(date +%F).dump
  ```

  Copy the dump off the VM, or also take Lightsail snapshots. Before restoring, read the note on
  `relay_account_deletions` in `docs/operations/02_connect-setup.md`.

- **Readable stack traces:** add `--enable-source-maps` to `NODE_OPTIONS` in the unit. This costs
  more memory at startup because the source map is about 26 MB.
- **Memory:** the relay uses about 200 MB of RSS when idle. The unit caps it at 700 MB
  (`MemoryMax`) and the V8 heap at 512 MB.
