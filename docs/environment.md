# Environment variables

Every setting lives in one `.env` file at the repository root. Create it with:

```sh
node scripts/setup-env.mjs
```

The script copies `.env.example` and fills in fresh secrets: an Ed25519 signing key, the internal
service secret and both database passwords. **Never commit `.env`**; it is in `.gitignore`. For a real
installation use `--live`, described in [deployment.md](deployment.md).

Each service validates its settings when it starts and exits with a clear message if one is missing or
malformed, so a typo fails fast instead of at the first request.

## Shared by every service

| Variable | Required | Default | What it does |
|---|---|---|---|
| `NODE_ENV` | no | `development` | `production` in Docker. |
| `HOST` | no | `0.0.0.0` | Address each service listens on. |
| `PORT` | no | per service (4001–4013, 4100) | Set by `docker-compose.yml`; leave unset in development. |
| `DATABASE_URL_TEMPLATE` | yes* | | Connection string with `{schema}` in place of the service's schema, for example `postgres://{schema}_svc:PASSWORD@127.0.0.1:5432/modaragna`. Each service connects as its own role and can only reach its own tables. |
| `DATABASE_URL` | yes* | | A single connection string instead of the template, for running one service on its own. |
| `INTERNAL_SERVICE_SECRET` | yes | | At least 32 characters. Signs the short-lived tokens services use to call each other. |
| `PUBLIC_APP_URL` | no | `http://localhost:3000` | The address users open. Used in emails and attendance QR links. |
| `LOG_LEVEL` | no | `info` | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`. |
| `SIMULATE_EXTERNALS` | no | `true` | `true` is the demo: the SIS, the photo portal and the camera feeds are simulated and labelled. `false` is a live installation: nothing is simulated, and what has no real source stays empty or off. |
| `CAMPUS_TZ` | no | `Africa/Cairo` | Time zone for timetables, attendance windows and simulated occupancy. |
| `<NAME>_SERVICE_URL` | no | `http://127.0.0.1:<port>` | Where each service reaches the others: `USER_`, `CAMPUS_`, `OCCUPANCY_`, `TWIN_`, `PREDICTION_`, `ENERGY_`, `LECTURE_`, `MINUTES_`, `SEARCH_`, `NOTIFICATION_`, `REPORT_`, `TIMETABLE_`, `ATTENDANCE_` and `EXTERNALS_SERVICE_URL`. Docker Compose sets them to the container names. |

\* Set one of `DATABASE_URL_TEMPLATE` or `DATABASE_URL`.

## Database

| Variable | Required | What it does |
|---|---|---|
| `POSTGRES_PASSWORD` | Docker only | Password of the `postgres` superuser in the database container. |
| `SERVICE_DB_PASSWORD` | yes | Password shared by the per-service roles (`users_svc`, `campus_svc`, …). `infra/postgres/01-service-roles.sh` creates the roles and schemas with it. Must match the password inside `DATABASE_URL_TEMPLATE`. |
| `TEST_DATABASE_URL_TEMPLATE` | tests only | Same shape as `DATABASE_URL_TEMPLATE`, pointing at the `modaragna_test` database that `scripts/test-db.sh` creates. Integration tests truncate it freely. |

## Sign-in and sessions (user service)

| Variable | Required | Default | What it does |
|---|---|---|---|
| `JWT_PRIVATE_KEY` | yes | | Ed25519 private key, PKCS#8 PEM with newlines written as `\n`. Signs access tokens. Other services fetch the public key from the user service. |
| `ACCESS_TOKEN_MINUTES` | no | `10` | Lifetime of an access token (1–60). Refresh tokens rotate on every use; sessions end after 30 minutes without activity. |
| `COOKIE_SECURE` | no | `false` | Set to `true` behind HTTPS so session cookies are only sent over TLS. A live installation with an https address refuses to start without it. |
| `SIGN_IN_PER_MINUTE` | no | `20` demo, `300` live | Sign-ins allowed per minute from one network address; reset emails get a quarter of it. A campus often shares one public address, so allow for a full lecture hall. Each account still locks after five wrong passwords. |
| `SIS_SYNC_MINUTES` | no | `15` | How often courses and enrolments are pulled from the SIS simulator; unused in a live installation. |

## Email

| Variable | Default | What it does |
|---|---|---|
| `SMTP_HOST` | `127.0.0.1` | SMTP server. In the demo, Mailpit catches every email. |
| `SMTP_PORT` | `1025` | |
| `SMTP_SECURE` | `false` | `true` for implicit TLS (usually port 465). |
| `SMTP_USER`, `SMTP_PASSWORD` | empty | Leave empty for Mailpit. With a user set, the connection must be encrypted, or nothing is sent. |
| `MAIL_FROM` | `Modaragna <no-reply@modaragna.local>` | Sender of password, welcome and alert emails. |

## Push notifications

They need no account, key or fee. The notification service makes its own key pair on first use and keeps it in the
database, so back up the database and every device stays connected. The server needs outgoing HTTPS to
`fcm.googleapis.com`, `jmt17.google.com`, `*.push.services.mozilla.com`, `*.push.apple.com` and `*.notify.windows.com`.

| Variable | Default | What it does |
|---|---|---|
| `PUSH_ENABLED` | `true` | `false` turns push off for everyone; alerts then arrive in the app and by email. |

`PUBLIC_APP_URL` (or the address in `MAIL_FROM`, when the site has no `https` address) is given to the push services as the contact.

## Lectures and AI

All AI settings are optional. Without keys the platform uses its built-in generators and labels their
output as such. See [`ai/README.md`](../ai/README.md).

| Variable | Default | What it does |
|---|---|---|
| `RECORDINGS_DIR` | `./data/recordings` | Where uploaded recordings are stored. A named volume (`/data/recordings`) in Docker, shared read-only with the minutes service. |
| `ANTHROPIC_API_KEY` | empty | Turns on Claude for minutes, summaries, quizzes and question answering. |
| `ANTHROPIC_MODEL` | `claude-sonnet-5-5` | Model used when the key is set. |
| `OPENAI_API_KEY` | empty | Turns on hosted Whisper transcription (files up to 25 MB). |
| `ASR_URL` | empty | A self-hosted, OpenAI-compatible transcription endpoint (for example a Whisper server). Takes priority over the hosted API and has no size limit. |
| `ASR_MODEL` | `whisper-1` | Model name sent to the transcription endpoint. |
| `ASR_API_KEY` | empty | Key for the endpoint in `ASR_URL`, if it needs one. `OPENAI_API_KEY` is never sent there. |
| `ASR_TIMEOUT_MINUTES` | `14` | How long to wait for one transcript. `setup-env.mjs --speech` sets 360. |

## Attendance

| Variable | Default | What it does |
|---|---|---|
| `ATTENDANCE_LATE_MINUTES` | `15` | A check-in more than this many minutes after the class starts is recorded as late (1–240). Late still counts as attended. |

## Forecasts

| Variable | Default | What it does |
|---|---|---|
| `FORECAST_HIGH_PERCENT` | `80` | Forecast occupancy, as a percentage of capacity, above which facility managers are alerted. |

## Web app

| Variable | Default | What it does |
|---|---|---|
| `DEMO_ACCOUNTS` | shown | Set to `false` to hide the demo accounts on the sign-in page. Always set it to `false` outside a demo. |
| `WEB_PROCESSES` | one per core, up to 4 | How many processes serve the web app in Docker. |
| `<NAME>_SERVICE_URL` | as above | Used in development, where the web app forwards `/api/<service>/…` itself. |

## Docker Compose only

These are read by `docker-compose.yml`, not by the services.

| Variable | Default | What it does |
|---|---|---|
| `COMPOSE_FILE` | `docker-compose.yml` | A live installation uses `docker-compose.yml:docker-compose.live.yml`. |
| `COMPOSE_PROFILES` | empty | `speech` also runs speech-to-text on this server, `counter` counts people in your cameras (live only). Separate them with a comma. |
| `COUNTER_THREADS` | all cores | How many processor cores people counting uses. |
| `SPEECH_MODEL`, `SPEECH_THREADS` | `small`, all cores | The speech model, and how many processor cores it uses. |
| `BACKUP_HOUR_UTC`, `BACKUP_KEEP_DAYS` | `1`, `14` | Live only: when the nightly backup runs, and how many days are kept. |
| `ENV_FILE` | `.env` | Which env file the containers load. |
| `GATEWAY_PORT` | `8080` | Host port of the Caddy gateway (HTTP). |
| `GATEWAY_TLS_PORT` | `443` | Host port for HTTPS when `SITE_ADDRESS` is a domain. |
| `SITE_ADDRESS` | `:80` | Set to a domain name (for example `campus.example.edu`) and Caddy obtains and renews a TLS certificate automatically. |
| `PUBLIC_APP_URL_DOCKER` | `http://localhost:8080` | `PUBLIC_APP_URL` inside the containers. |
| `SMTP_HOST_DOCKER`, `SMTP_PORT_DOCKER` | `mail`, `1025` | SMTP server inside the containers (Mailpit by default). |
| `MAILPIT_PORT` | `8025` | Host port of the Mailpit inbox, bound to `127.0.0.1` only. |

## Hosted demo only

Set by the hosting platform for the all-in-one demo (Vercel or `render.yaml`). A normal deployment leaves them empty.

| Variable | Default | What it does |
|---|---|---|
| `DEMO_IN_PROCESS` | empty | `true` runs the services inside the web app instead of behind the gateway. |
| `DATABASE_URL_UNPOOLED`, `POSTGRES_URL_NON_POOLING`, `POSTGRES_URL` | empty | Names that database hosts use for the connection string. The first one set is used, then `DATABASE_URL`. |
| `DB_POOL_MAX` | `10` | Database connections per service. The demos use 3 or 4. |
| `DB_PREPARE` | `true` | `false` turns off prepared statements, for transaction poolers. |
| `DB_ROLE_SEARCH_PATH` | empty | `true` when the database role already sets its schema, for poolers that refuse it at start-up. |
| `JWT_KEY_SEED` | empty | Secret from which the demo derives its signing key when `JWT_PRIVATE_KEY` is not set. |
| `SEED_ON_START` | empty | `true` loads the demo data when the database has no users. |
