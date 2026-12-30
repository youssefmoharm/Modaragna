# API

Every endpoint the web app and other clients can call, under `/api`. Generated from the code by
`node scripts/api-docs.mjs`; do not edit by hand.

- **Sign-in:** `POST /api/users/auth/login` sets the session cookies. Everything else needs them.
- **Bodies** are JSON and checked with Zod. An error is `{ "error": { "code", "message", "details"? } }`; the app translates the code.
- **Lists** take `page` and `pageSize` where there can be many rows, and answer with `total`.
- **Roles:** the service itself refuses anyone else with 403 and writes the refusal to the audit log. "Signed in"
  means that any role may call it and the service answers only with that person's own records or public campus facts.
- Routes under `/internal` are for the services only. The gateway blocks them, so they are not listed.

## Attendance service

| Method | Path | Who |
|---|---|---|
| GET | `/api/attendance/teaching` | instructor |
| POST | `/api/attendance/sessions/:sessionId/open` | instructor |
| POST | `/api/attendance/occurrences/:id/close` | instructor |
| GET | `/api/attendance/occurrences/:id/qr` | instructor |
| GET | `/api/attendance/occurrences/:id` | instructor |
| POST | `/api/attendance/occurrences/:id/students/:studentId/correction` | instructor |
| POST | `/api/attendance/submit-qr` | student |
| GET | `/api/attendance/now` | student |
| GET | `/api/attendance/mine` | student |
| GET | `/api/attendance/mine/history` | student |
| GET | `/api/attendance/courses/:id/report` | instructor |
| GET | `/api/attendance/overview` | administrator |
| GET | `/api/attendance/students/:id/records` | student, instructor |

## Campus service

| Method | Path | Who |
|---|---|---|
| GET | `/api/campus/lab-access/readers` | administrator, it administrator |
| POST | `/api/campus/lab-access/readers` | it administrator |
| POST | `/api/campus/lab-access/readers/:id/key` | it administrator |
| DELETE | `/api/campus/lab-access/readers/:id` | it administrator |
| POST | `/api/campus/lab-access/door` | see note |
| POST | `/api/campus/imports/rooms` | administrator |
| GET | `/api/campus/lab-access/labs` | every role |
| PUT | `/api/campus/lab-access/labs/:id/policy` | administrator |
| POST | `/api/campus/lab-access/attempts` | instructor, teaching assistant |
| POST | `/api/campus/lab-access/simulate` | it administrator |
| GET | `/api/campus/lab-access/attempts` | administrator, it administrator |
| GET | `/api/campus/lab-access/grants` | every role |
| POST | `/api/campus/lab-access/grants` | administrator |
| POST | `/api/campus/lab-access/grant-requests` | instructor |
| POST | `/api/campus/lab-access/grants/:id/decision` | administrator |
| POST | `/api/campus/lab-access/grants/:id/revoke` | administrator |
| GET | `/api/campus/incidents` | administrator, it administrator |
| GET | `/api/campus/incidents/:id` | administrator, it administrator |
| POST | `/api/campus/incidents/:id/actions` | it administrator |
| GET | `/api/campus/lab-access/summary` | administrator, it administrator |
| GET | `/api/campus/buildings` | every role |
| GET | `/api/campus/buildings/:id` | every role |
| POST | `/api/campus/buildings` | administrator |
| PATCH | `/api/campus/buildings/:id` | administrator |
| DELETE | `/api/campus/buildings/:id` | administrator |
| GET | `/api/campus/spaces` | every role |
| GET | `/api/campus/spaces/:id` | every role |
| POST | `/api/campus/spaces` | administrator |
| PATCH | `/api/campus/spaces/:id` | administrator |
| DELETE | `/api/campus/spaces/:id` | administrator |
| GET | `/api/campus/equipment` | every role |
| POST | `/api/campus/equipment` | administrator, it administrator |
| DELETE | `/api/campus/equipment/:id` | administrator, it administrator |
| PUT | `/api/campus/spaces/:id/equipment` | administrator, it administrator |
| GET | `/api/campus/cameras` | it administrator |
| POST | `/api/campus/cameras` | it administrator |
| PATCH | `/api/campus/cameras/:id` | it administrator |
| DELETE | `/api/campus/cameras/:id` | it administrator |
| POST | `/api/campus/cameras/:id/key` | it administrator |
| GET | `/api/campus/maintenance` | instructor, teaching assistant, administrator, facility manager, it administrator |
| GET | `/api/campus/maintenance/summary` | instructor, teaching assistant, administrator, facility manager, it administrator |
| GET | `/api/campus/maintenance/analytics` | facility manager, it administrator, administrator |
| GET | `/api/campus/maintenance/technicians` | facility manager, it administrator, administrator |
| POST | `/api/campus/maintenance/technicians` | facility manager, administrator |
| PUT | `/api/campus/maintenance/technicians/:id` | facility manager, administrator |
| GET | `/api/campus/maintenance/:id` | instructor, teaching assistant, administrator, facility manager, it administrator |
| POST | `/api/campus/maintenance` | instructor, teaching assistant, administrator, facility manager, it administrator |
| POST | `/api/campus/maintenance/:id/actions` | instructor, teaching assistant, administrator, facility manager, it administrator |
| POST | `/api/campus/maintenance/:id/photos` | instructor, teaching assistant, administrator, facility manager, it administrator |
| GET | `/api/campus/maintenance/:id/photos/:photoId` | instructor, teaching assistant, administrator, facility manager, it administrator |

## Energy service

| Method | Path | Who |
|---|---|---|
| GET | `/api/energy/recommendations` | facility manager |
| POST | `/api/energy/recommendations/:id/decision` | facility manager |
| GET | `/api/energy/thresholds` | facility manager |
| PUT | `/api/energy/thresholds` | facility manager |
| POST | `/api/energy/readings/upload` | facility manager |
| GET | `/api/energy/uploads` | facility manager |
| GET | `/api/energy/comparison` | facility manager |

## Lecture service

| Method | Path | Who |
|---|---|---|
| GET | `/api/lectures/recordings` | instructor |
| POST | `/api/lectures/recordings` | instructor |
| GET | `/api/lectures/recordings/:id` | instructor |
| GET | `/api/lectures/recordings/:id/media` | instructor |
| DELETE | `/api/lectures/recordings/:id` | instructor |
| POST | `/api/lectures/recordings/:id/retry` | instructor |

## Minutes service

| Method | Path | Who |
|---|---|---|
| GET | `/api/minutes/recordings/:recordingId` | instructor |
| PUT | `/api/minutes/recordings/:recordingId` | instructor |
| POST | `/api/minutes/recordings/:recordingId/publish` | instructor |
| POST | `/api/minutes/recordings/:recordingId/unpublish` | instructor |
| GET | `/api/minutes/review-queue` | instructor |
| GET | `/api/minutes/published` | student, instructor |
| GET | `/api/minutes/published/:id` | student, instructor |

## Notification service

| Method | Path | Who |
|---|---|---|
| GET | `/api/notifications/alarms` | administrator, facility manager, it administrator |
| GET | `/api/notifications/alarms/summary` | administrator, facility manager, it administrator |
| GET | `/api/notifications/alarms/rules` | administrator, facility manager, it administrator |
| PUT | `/api/notifications/alarms/rules/:type` | administrator |
| GET | `/api/notifications/alarms/settings` | every role |
| PUT | `/api/notifications/alarms/settings` | every role |
| GET | `/api/notifications/alarms/people` | administrator, facility manager, it administrator |
| GET | `/api/notifications/alarms/:id` | administrator, facility manager, it administrator |
| POST | `/api/notifications/alarms/:id/actions` | administrator, facility manager, it administrator |
| GET | `/api/notifications/announcements` | every role |
| GET | `/api/notifications/announcements/all` | administrator |
| POST | `/api/notifications/announcements` | administrator |
| DELETE | `/api/notifications/announcements/:id` | administrator |
| GET | `/api/notifications` | every role |
| GET | `/api/notifications/unread-count` | every role |
| POST | `/api/notifications/:id/read` | every role |
| POST | `/api/notifications/read-all` | every role |
| GET | `/api/notifications/preferences` | every role |
| PUT | `/api/notifications/preferences` | every role |
| GET | `/api/notifications/integrations` | administrator, it administrator |
| POST | `/api/notifications/integrations/:service/retry` | it administrator |
| GET | `/api/notifications/push` | every role |
| POST | `/api/notifications/push/devices` | every role |
| POST | `/api/notifications/push/devices/current` | every role |
| DELETE | `/api/notifications/push/devices/:id` | every role |
| POST | `/api/notifications/push/devices/:id/test` | every role |

## Occupancy service

| Method | Path | Who |
|---|---|---|
| POST | `/api/occupancy/counters/report` | see note |
| GET | `/api/occupancy/areas/current` | administrator, facility manager, it administrator |
| GET | `/api/occupancy/areas/:id/history` | administrator, facility manager, it administrator |
| GET | `/api/occupancy/buildings/:id/history` | administrator, facility manager, it administrator |

## Prediction service

| Method | Path | Who |
|---|---|---|
| GET | `/api/prediction/forecast` | administrator, facility manager |
| GET | `/api/prediction/accuracy` | administrator, facility manager |

## Report service

| Method | Path | Who |
|---|---|---|
| GET | `/api/reports` | administrator, facility manager, it administrator |
| POST | `/api/reports` | administrator, facility manager, it administrator |
| GET | `/api/reports/:id` | administrator, facility manager, it administrator |
| GET | `/api/reports/:id/export` | administrator, facility manager, it administrator |
| GET | `/api/reports/access` | administrator, facility manager, it administrator |

## Search service

| Method | Path | Who |
|---|---|---|
| POST | `/api/search/ask` | student |
| POST | `/api/search/answers/:id/rating` | student |
| GET | `/api/search/history` | student |

## Timetable service

| Method | Path | Who |
|---|---|---|
| POST | `/api/timetable/assistant/ask` | administrator, it administrator |
| GET | `/api/timetable/dashboard` | administrator, it administrator |
| GET | `/api/timetable/dashboard/options` | administrator, it administrator |
| POST | `/api/timetable/imports/timetable` | administrator |
| GET | `/api/timetable/insights/rooms` | administrator, facility manager |
| GET | `/api/timetable/insights/forecast` | administrator, facility manager |
| GET | `/api/timetable/sessions` | student, instructor, teaching assistant, administrator |
| GET | `/api/timetable/calendar` | student, instructor, teaching assistant, administrator |
| POST | `/api/timetable/sessions` | administrator |
| PATCH | `/api/timetable/sessions/:id` | administrator |
| DELETE | `/api/timetable/sessions/:id` | administrator |
| POST | `/api/timetable/simulations` | administrator |
| POST | `/api/timetable/simulations/:id/apply` | administrator |
| POST | `/api/timetable/simulations/:id/discard` | administrator |
| GET | `/api/timetable/sessions/:id/attendance` | administrator, instructor |
| GET | `/api/timetable/patterns` | administrator, it administrator |
| POST | `/api/timetable/requests` | instructor, teaching assistant |
| POST | `/api/timetable/requests/preview` | instructor, teaching assistant |
| GET | `/api/timetable/requests` | instructor, teaching assistant, administrator |
| GET | `/api/timetable/requests/:id` | instructor, teaching assistant, administrator |
| POST | `/api/timetable/requests/:id/decision` | administrator |
| POST | `/api/timetable/requests/:id/accept` | instructor, teaching assistant |
| POST | `/api/timetable/requests/:id/cancel` | instructor, teaching assistant |
| GET | `/api/timetable/bookings` | instructor, teaching assistant, administrator |
| POST | `/api/timetable/sessions/:id/cancellations` | administrator, instructor |
| DELETE | `/api/timetable/sessions/:id/cancellations/:date` | administrator, instructor |
| GET | `/api/timetable/changes` | administrator |

## Twin service

| Method | Path | Who |
|---|---|---|
| GET | `/api/twin/map` | administrator, facility manager |
| GET | `/api/twin/buildings/:id` | administrator, facility manager |
| GET | `/api/twin/utilization` | administrator, facility manager |
| GET | `/api/twin/flags/history` | administrator, facility manager |

## User service

| Method | Path | Who |
|---|---|---|
| GET | `/api/users/.well-known/jwks.json` | see note |
| GET | `/api/users/platform` | signed in |
| GET | `/api/users/audit` | administrator, it administrator |
| GET | `/api/users/audit/summary` | administrator, it administrator |
| POST | `/api/users/auth/login` | see note |
| POST | `/api/users/auth/refresh` | see note |
| POST | `/api/users/auth/logout` | see note |
| POST | `/api/users/auth/password-reset` | see note |
| POST | `/api/users/auth/password-reset/confirm` | see note |
| POST | `/api/users/auth/change-password` | see note |
| GET | `/api/users/me` | signed in |
| PATCH | `/api/users/me` | signed in |
| GET | `/api/users/courses` | signed in |
| GET | `/api/users/courses/:id/students` | administrator, instructor |
| PUT | `/api/users/courses/:id/instructors` | administrator |
| PUT | `/api/users/courses/:id/tas` | administrator |
| GET | `/api/users/sis/status` | administrator |
| POST | `/api/users/sis/sync` | administrator |
| GET | `/api/users/departments` | signed in |
| POST | `/api/users/departments` | administrator |
| PATCH | `/api/users/departments/:id` | administrator |
| DELETE | `/api/users/departments/:id` | administrator |
| POST | `/api/users/imports/people` | administrator |
| POST | `/api/users/imports/enrolments` | administrator |
| GET | `/api/users/users` | administrator, it administrator |
| GET | `/api/users/users/:id` | administrator, it administrator |
| POST | `/api/users/users` | administrator |
| PATCH | `/api/users/users/:id` | administrator |
| POST | `/api/users/users/:id/unlock` | administrator |

"See note": sign-in and password routes are open and rate limited, and device routes take the device's private key instead of a session.
