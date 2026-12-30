# Known limitations

What this build does not do yet, so nobody is surprised. "Demo" and "live" are the two ways to run it
(see [deployment.md](deployment.md)); a live installation leaves a feature empty or off rather than
inventing data for it.

## Simulated systems

- **The demo simulates the SIS, the photo portal and the cameras** (`services/externals-sim`) and labels
  the data. A live installation does not run the simulator.
- **Student information system.** There is no live connection yet; it needs the university's API access.
  A live installation loads people, courses, enrolments, rooms and the timetable from CSV files instead.
- **Face recognition** compares simulated face signatures, so it is off in a live installation and
  attendance uses the QR code. A real model needs a consent and data protection review first.
- **People counting** works with ordinary IP cameras (`tools/people-counter`) or any device that sends its number
  with a private key. It was tried with public photos and a simulated
  camera stream (RTSP), not yet with a real camera, and on crowded photos it is
  below the accuracy target (NFR5). The measurements are in [deployment.md](deployment.md). Without a counter, shared
  areas show no number, and forecasts and energy advice have nothing to work from.
- **Laboratory doors** have a real interface: a card reader sends a card number with a private key and is
  told whether to open. No reader is included, and none has been tried yet. "Allowed" in the log means the
  door was told to open, not that someone walked in.

## Screens

- **The timetable has no term dates.** An academic period is the term written on the course, and a weekly class
  repeats every week until it is removed.
- **The department filter of the timetable** uses the department of the instructor.
- **Maintenance priority** weighs the kind of place (laboratory, classroom, shared area). Buildings have no
  importance of their own in the data.
- **Late arrivals** exist from this version on. Records made before it say present or absent.
- **The campus map is a drawing** traced from the campus site plan, not a satellite map. The plan gives the names,
  outlines and positions of 20 places. It gives no heights, floors or rooms, so every building is drawn equally tall and
  only the five linked to building records (`ENG`, `SCI`, `ADM`, and `LIB` with `STU`) list rooms, which are sample data.
  A building record is placed by its code (`frontend/src/components/map/site.ts`), so adding one with the code `PHA`
  attaches its rooms to the Faculty of Pharmacy. A record whose code is not on the plan appears in the directory only. The map has no walking
  or accessible routes, because the plan gives none.
- **Administrators see attendance as totals per course and week, not per student.** A student's attendance belongs to
  the student and their instructor.

## Alarms and notifications

- Alerts reach a person in the app, by email and as push notifications. There is no SMS or phone call, and none of the
  three is guaranteed to arrive in time, so an emergency on campus still needs the usual phone numbers.
- Push is off until a person turns it on, once in each browser, under Settings. It needs a secure (`https`) address and a
  current Chrome, Edge, Firefox or Safari. On iPhone and iPad, the site must be added to the Home Screen first.
- Push goes through the services of Google, Mozilla, Apple and Microsoft, so the server needs outgoing internet access.
  They cannot read the messages, which are encrypted for one browser, but they can see that one was sent and when.
- Delivery to a real phone has not been tested yet. The tests cover the messages, the settings, and showing a
  notification in Chromium; the push service itself is replaced in them.
- Push runs only while the server runs. On the hosted demo, which sleeps between visits, it can be late.
- An open page learns of a new alert within about 15 seconds, because it asks for it, or at once where push is on.
- The service that raises alarms cannot report that it is down itself. Watch it from outside with `/health`.
- What people type (fault titles, comments, reasons) is shown in the language it was written in.

## AI

- Without `ANTHROPIC_API_KEY`, minutes, summaries and quizzes come from a built-in extractive generator,
  and lecture questions are answered with the most relevant sentences rather than written answers. Both
  are labelled in the interface.
- Without `OPENAI_API_KEY` or `ASR_URL` there is no real transcription. An instructor can attach their
  own transcript to an upload. Without one, the demo uses a sample transcript marked as simulated, and a
  live installation refuses the upload and asks for a transcript.
- The hosted Whisper API accepts files up to 25 MB. Longer recordings need a self-hosted endpoint in
  `ASR_URL`.
- The Claude and OpenAI code paths have not been run against the real APIs in this environment, because
  no keys were provided.
- The speech-to-text container (`--speech`) was tried with short recordings of clear read speech, not with a
  real lecture. Its best measured model got about 1 Arabic word in 10 wrong and
  needs about 1 hour 40 minutes for an hour of audio on 4 cores, not the 15 minutes of NFR3. See `docs/deployment.md`.

## Product

- Slides are read from PDF files only. Text inside pictures and diagrams is skipped, and a scanned PDF has none.
- Without an AI key, a question finds only lectures in its own language: an Arabic question does not match English slides.
- One server runs everything. There is no failover, and no monitoring beyond health checks and logs.
- Timezone is one per campus (`CAMPUS_TZ`).

## Testing gaps

- The live installation test uploads a recording with a transcript; transcription itself is not part of the automated tests.
- The live installation was rehearsed on one machine with a handful of accounts: not on a public server,
  not with a certificate from a public authority and not with a real mail server. The load test and
  the security scan ran on the demo.
- The rehearsal in `tests/e2e/live` is run by hand; CI runs the demo suite only.

## Repository setup (needs a repository owner)

These items from the "Set up the GitHub repository" issue cannot be done from code:

- Add the six team members as collaborators.
- Protect `main` (and `implement`): pull requests with one review, CI required.
- Create labels, the project board (To Do, In Progress, Done) and the Sprint 1–14 milestones.
- Choose a licence. No `LICENSE` file is included because that is the team's decision.
