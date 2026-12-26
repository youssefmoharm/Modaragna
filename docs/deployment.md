# Deployment

Modaragna ships as a Docker Compose stack: 13 services and the simulators, the web app, PostgreSQL 16,
Mailpit and a Caddy gateway. The same images run a demo on a laptop and a single-server deployment.

There are two ways to run it, and one setting separates them:

| | Demo | Live |
|---|---|---|
| `SIMULATE_EXTERNALS` | `true` | `false` |
| People, courses, rooms | made-up demo data | your own, from CSV files or typed in |
| Laboratory doors | simulated entries | your own card readers; a door without one is not controlled |
| People counts | simulated cameras | your own counting devices; no device, no number |
| Attendance | simulated face recognition and QR codes | QR codes, and corrections by the instructor |
| Email | caught by Mailpit, nothing is sent | your mail server |
| Backups | none | every night |

Read [limitations.md](limitations.md) before putting real users on it.

## 1. Run the demo

```sh
node scripts/setup-env.mjs
docker compose up -d --build --wait
docker compose run --rm seed
```

Open <http://localhost:8080>; emails land in Mailpit at <http://localhost:8025>. `seed --reset` wipes the
demo data and loads it again.

The gateway is the only container that publishes a port to the network. Postgres and the services stay
on the internal Compose network; Mailpit is bound to `127.0.0.1`. The gateway also refuses every
`/api/<service>/internal/…` route, which is reserved for service-to-service calls.

## 2. Install it for real use

You need:

- a Linux server with Docker and Compose v2, 2 CPU cores, 4 GB of memory and disk for the recordings;
- a domain name that points at the server, with ports 80 and 443 open;
- an account on a mail server, because people set their passwords from an emailed link.

On the server:

```sh
git clone <this repository> modaragna && cd modaragna
read -rs SMTP_PASSWORD && export SMTP_PASSWORD      # type the mail password; it is not shown or logged
node scripts/setup-env.mjs --live --domain campus.example.edu \
  --smtp-host smtp.example.edu --smtp-port 587 --smtp-user modaragna \
  --mail-from "Modaragna <no-reply@example.edu>"
docker compose up -d --build --wait
docker compose run --rm seed --first-admin registrar@example.edu "Full Name"
```

`setup-env.mjs` needs Node 22. It generates the secrets on the server, turns the simulators and demo
accounts off, and adds `docker-compose.live.yml` to every later `docker compose` command through
`COMPOSE_FILE`. It refuses to overwrite a live `.env`: new secrets would lock the services out of the
database. Keep a copy of `.env` somewhere safe and private; a backup cannot be used without the
server's setup, and never commit it.

The last command prints a link that works once, within 24 hours, for the first administrator to choose
a password. Demo data and `--reset` are refused on a live installation. Caddy obtains and renews the
HTTPS certificate itself.

### Load your data

The administrator's dashboard lists what is still missing until each step has data. The order matters,
because later files refer to earlier ones:

1. **Departments**: type them in.
2. **Rooms** (Campus → Import rooms), **people** (Users → Import people), then **courses and class lists**
   (Courses → Import courses).
3. **Timetable**: import the weekly classes (Timetable → Import timetable) or add them one by one.

Every import takes a CSV file saved from Excel or Google Sheets, up to 20,000 rows. It first shows what
would change and which lines have a problem. Nothing is saved until you confirm, and lines with a problem
are skipped. Importing the same file again changes nothing, and an empty cell never clears a value.

| File | Required columns | Optional columns |
|---|---|---|
| Rooms | `building_code`, `name`, `kind`, `floor`, `capacity` | `name_ar`, `area_type`, `department`, `restricted`; for a new building's first row `building_name`, `building_name_ar`, `latitude`, `longitude` |
| People | `email`, `full_name`, `role` | `full_name_ar`, `student_number`, `department`, `card_number` |
| Courses | `course_code`, `course_title`, `term` | `course_title_ar`, `student_number`, `instructor_email` |
| Timetable | `course_code`, `building_code`, `room`, `day`, `start_time`, `end_time` | `term` (when a code exists in several terms), `instructor_email` (when a course has several) |

The courses file has one row per student in a course. New people get a welcome email with a link to set
their password, 50 emails a minute. An import never changes the role of an existing account.
The timetable import never moves or removes a class; it adds the ones that are missing and skips clashes.

### Connect people counters

Any device or software that can send a web request can report how many people are in a shared area:

1. On the Cameras screen, register a counter for the area and choose **Create key**. The key is shown once.
2. Send the number every minute:

```sh
curl -X POST https://campus.example.edu/api/occupancy/counters/report \
  -H "Authorization: Bearer <key>" -H "Content-Type: application/json" -d '{"people": 12}'
```

Only the number is accepted, never an image. An area with several counters gets their sum. If one of them
is silent for 3 minutes the area shows no number, because the rest would look like a real, lower count, and IT is alerted after 10 minutes.

### Count people with your cameras

`tools/people-counter` turns ordinary IP cameras into people counters. It takes one picture per camera every
minute, counts the people in memory and sends only the number. Pictures are never saved or sent, and camera
addresses are never written to the log. It looks for people, not faces, and cannot tell who anyone is.

1. On the Cameras screen, register a counter for each camera and choose **Create key**.
2. On the server, make a folder `counter` next to `docker-compose.yml`, and copy
   `tools/people-counter/cameras.example.json` into it as `cameras.json`. Fill in each camera's address and
   key. The file holds camera passwords, so git ignores it. The container runs as its own user and must be able to
   read the file (`chmod 644`), so do not keep it on a server that other people sign in to.
3. Compare its numbers with what you see, without sending anything:

   ```sh
   docker compose --profile counter build counter
   docker compose run --rm counter --once --dry-run
   ```
4. Add `counter` to `COMPOSE_PROFILES` in `.env` (`COMPOSE_PROFILES=counter`, or `speech,counter`), then run
   `docker compose up -d --wait`.

If the server cannot reach the cameras, run the same image on a computer near them and set `"server"` in
`cameras.json` to `https://campus.example.edu/api/occupancy`.

**How accurate it is.** Measured on 84 public street and shopping-mall photos (MOT17), against the people who are
at least a quarter visible:

| `"detail"` | Average error | Pictures within 10% or 1 person | All pictures together | Time per picture, 4 cores |
|---|---|---|---|---|
| `normal` | 2.7 of 14.8 people | 39% | 101% of the real total | about 1.3 seconds |
| `fast` | 4.1 of 14.8 people | 30% | 86% of the real total | about 0.3 seconds |

So it is good enough to tell quiet from busy, but **it does not reach the accuracy target** (NFR5: within 10%
in 90% of pictures) on these crowded photos. It has not been measured on a real campus camera. A camera mounted high, with a clear view of the
whole area, does better than one looking along a crowd. With `normal`, 4 cores handle at most about 40 cameras a
minute with nothing else running; give a larger campus its own computer for counting.

### Connect laboratory doors

A door controller that can send a web request asks the platform whether to open:

1. Put each person's card number on their account (the `card_number` column, or Users → the person).
   Capitals, spaces, colons and dashes do not matter. Use the number the reader actually sends; some
   readers send the same card in another form.
2. As IT, open Lab access → Door readers and add one reader per door. Its key is shown once.
3. For each card, the controller sends:

```sh
curl -X POST https://campus.example.edu/api/campus/lab-access/door \
  -H "Authorization: Bearer <key>" -H "Content-Type: application/json" -d '{"card": "04A21B9C"}'
```

The answer is `{"open": true, "reason": "department"}` or `{"open": false, "reason": "outside_hours"}`.
Open the door only on `"open": true`. The rules are those on the Lab access screen. Every card is logged, and
a refusal or an unknown card raises an incident for IT.

**Safety.** Leaving must never depend on this system: doors need a mechanical exit and must follow the
local fire rules. Decide what the controller does when it gets no answer, and keep a physical key.
A card number can be copied from many cheap cards, so do not make this the only protection for
dangerous or valuable equipment.

### Turn on speech-to-text

Without it, instructors attach a transcript to each recording. There are two ways to have recordings
transcribed:

- **On this server, without a key.** Add `--speech large-v3-turbo-q5_0` to `setup-env.mjs`. On a server that is already
  installed, add these lines to `.env` and run `docker compose up -d --build --wait`:

  ```sh
  COMPOSE_PROFILES=speech
  SPEECH_MODEL=large-v3-turbo-q5_0
  ASR_URL=http://speech:8080/v1/audio/transcriptions
  ASR_TIMEOUT_MINUTES=360
  ```

  The first start downloads the model from huggingface.co and checks it. After that, no recording leaves
  the server. Recordings are handled one at a time.

  | `SPEECH_MODEL` | Download | Wrong words, Arabic | Wrong words, English | Time for one hour of audio | Memory |
  |---|---|---|---|---|---|
  | `tiny` | 75 MB | not measured | | | |
  | `base` | 142 MB | 45% | 19% | about 8 minutes | 0.4 GB |
  | `small` | 466 MB | 28% | 12% | about 20 to 25 minutes | 0.7 GB |
  | `medium` | 1.5 GB | not measured | | | |
  | `large-v3-turbo-q5_0` | 547 MB | 10% | not measured | about 1 hour 40 minutes | 0.9 GB |

  Measured on 4 processor cores with a few minutes of clear, read speech (the public FLEURS recordings:
  4 minutes of formal Arabic, 3 of English), so treat them as a guide. A real lecture, with
  dialect, two languages or a distant microphone, will do worse. For Arabic lectures choose
  `large-v3-turbo-q5_0`, and try one real lecture first. While it works it uses every core; set
  `SPEECH_THREADS` lower to keep the rest of the platform quick.

  The server must reach huggingface.co and the download host it redirects to (`us.aws.cdn.hf.co` when this was
  written). If it cannot, copy `ggml-<model>.bin` into the speech container's `/models` folder.
- **With OpenAI.** Set `OPENAI_API_KEY`. Recordings up to 25 MB are sent to OpenAI.

Transcripts contain mistakes either way, so instructors review the minutes before students see them.

### How many people it can serve

Measured with `scripts/load-test.mjs`: 1,000 signed-in people for 2 minutes with 50 simulated cameras, on one machine with
4 processor cores and 16 GB of memory that also ran the test itself.

| Each person opens a screen every | Pages, 95% within | Current count, 95% within | Failures |
|---|---|---|---|
| 30 seconds | 0.1 to 0.5 seconds | 0.03 seconds | none |
| 15 seconds | 2.6 seconds (target 2; without the extra cameras) | 0.05 seconds | none |

Pages need the most processor time. The web app starts one process per core, up to 4; `WEB_PROCESSES` changes that. The
test ran over plain HTTP on the same machine, so it does not include your network or encryption. Repeat it on your
own server with the demo data before relying on these numbers.

### Rehearse it first

`--domain localhost` installs the live setup on one machine with a certificate made by Caddy.
`pnpm --filter @modaragna/e2e run test:live` then walks through the first sign-in, the imports, QR
attendance and a people counter; the settings are described in `tests/e2e/live/playwright.config.ts`.

## 3. Backups and restore

A live installation writes a backup to `./backup` on the server every night at 01:00 UTC
(`BACKUP_HOUR_UTC`) and keeps 14 days (`BACKUP_KEEP_DAYS`): one file with every service's data and one
with the lecture recordings. Take one by hand with `docker compose exec backup sh /scripts/backup.sh`.
`docker compose logs backup` shows a line for each run and `BACKUP FAILED` when one did not finish.

**Copy the folder to another machine every day.** A backup on the same disk does not survive that disk.
The files hold personal data, so store them encrypted.

To restore, on the same server or on a new one with this repository and the saved `.env`:

```sh
sh scripts/restore.sh backup/modaragna-<time>.dump backup/recordings-<time>.tgz
```

It asks for confirmation, stops the application, replaces **all** data and starts everything again. If
the database file cannot be read to the end, the current data stays as it was. Both cases, onto an empty
server and over existing data, were rehearsed with a small data set and took under 20 seconds each.
Rehearse it again with your own data; the requirement is to be back within 4 hours and to lose at most
24 hours of data.

## 4. Updating

```sh
git pull
docker compose up -d --build --wait
```

Each service applies its own pending database migrations when it starts, inside its own schema.
Migrations only move forward; take a backup before every update:
`docker compose exec backup sh /scripts/backup.sh`.

## 5. Operating it

- `docker compose ps` shows the health of every container; each service has a `/health` check.
- `docker compose logs -f <service>` follows one service's structured JSON logs.
- The Cameras screen shows camera health; offline cameras alert facility managers after a few minutes.
- The Audit log screen records every sign-in, administrative change and refused access. Audit rows cannot
  be edited and cannot be deleted for 12 months.

## 6. Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request:

- **check**: type checks, unit tests and integration tests against a Postgres service container. Every service must
  keep 70% of its lines covered.
- **e2e**: builds the Docker images, starts the full stack, seeds it, and runs the Playwright suite
  (functional, accessibility and phone-size tests, and every screen in Chromium, Firefox and WebKit) through the gateway.
