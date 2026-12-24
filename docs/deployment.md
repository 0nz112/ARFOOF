# Deployment

The simplest way is one Linux server: see [launch.ar.md](launch.ar.md). For GitHub and Railway: [railway.ar.md](railway.ar.md). The steps below are for other hosts.

## Parts

| Part | Image | Public | Secrets it receives |
| --- | --- | --- | --- |
| migrate | `infrastructure/docker/migrate.Dockerfile` | no, runs once per release | `DATABASE_ADMIN_URL`, `DATABASE_URL`, `DATABASE_PLATFORM_URL` |
| api | `infrastructure/docker/api.Dockerfile` | **no** | `DATABASE_URL`, `DATABASE_PLATFORM_URL`, `REDIS_URL`, `APP_SECRET`, `MFA_ENCRYPTION_KEY` |
| admin | `web.Dockerfile` with `APP=admin` | yes | `API_INTERNAL_URL`, and on Railway `CLIENT_IP_HEADER` |
| dashboard, pos | `web.Dockerfile` with `APP=dashboard` or `APP=pos` | yes | `API_INTERNAL_URL`, and on Railway `CLIENT_IP_HEADER` |
| storefront | `web.Dockerfile` with `APP=storefront` | yes | the same, plus `PLATFORM_BASE_DOMAIN` |
| backup | `backup.Dockerfile` | no | `BACKUP_DATABASE_URL`, `BACKUP_PASSPHRASE` |

Never give `DATABASE_ADMIN_URL` to the API.

## Order

1. Create PostgreSQL 16 and Redis 7 on a private network.
2. Set the variables from `.env.example`, with `NODE_ENV=production`, new random secrets, long database passwords (letters and digits only, since they go in a URL), and the real `https://` origins.
3. Run **migrate** and wait for it to succeed.
4. Start **api**, then **admin** and **dashboard**.
5. In the api container run `node dist/create-admin.js you@example.com "Your Name"`.

Keep `MFA_ENCRYPTION_KEY` safe. Without it, staff authenticators stop working and each must be reset with `--reset`.

## Proxy and visitor addresses

Rate limits depend on the visitor's real address. The web apps must sit behind a proxy that **appends** the address to `X-Forwarded-For` (Caddy, nginx and most platforms do). With one such proxy, `TRUST_PROXY_HOPS=1` is right. Add one for each extra proxy, such as Cloudflare. To check: sign in, then look at the `ip` column of the newest row in `sessions`. It should be your own address.

## Railway

Follow [railway.ar.md](railway.ar.md). `.railway/railway.ts` describes every service, variable and volume, so nothing is typed by hand. Its types and the resulting list of services were checked, and the API was started with the same settings against an empty database. It has not been applied to a real Railway account.

Choices worth knowing:

- PostgreSQL is pinned to 16. Railway's default is newer, and the backup image must have the same major version as the server.
- Every service starts at the same time, so the API waits up to 15 minutes for the newest migration (`LATEST_MIGRATION`) and only then reports healthy.
- The API listens on IPv6 as well when the machine has it, because private networks there may use it.
- The API runs as root (`RAILWAY_RUN_UID=0`), since Railway mounts volumes for root only. Setting the four `S3_` values instead of the volume avoids this.
- `CLIENT_IP_HEADER=x-real-ip` on the web services: Railway's `X-Forwarded-For` can end in an internal address that changes, which would defeat the rate limits.
- Shops open at `<storefront>/s/<code>`. A wildcard such as `*.sanad.iq` on the storefront cannot live beside `admin.sanad.iq` on another service.
- The backup service cannot reach the photos, because a volume belongs to one service.

## Private Linux server

`sudo bash deploy/install.sh` does everything, including certificates for every shop.

## Undoing a release

Redeploy the previous image. Migrations only add things unless someone explicitly allows otherwise, so the previous version keeps working. Run a backup first: `docker compose exec backup /opt/backups/backup.sh`.

## Restoring

`restore.sh --into NEW_NAME FILE` restores into a new database and never touches the existing one. Check it, then point the services at it. The photo archive is unpacked with `openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE -in FILE | tar -xz -C FOLDER`.

Keep a second copy away from the server: put an rclone configuration in `deploy/rclone/` and set `BACKUP_REMOTE`.
