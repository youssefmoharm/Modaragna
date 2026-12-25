-- Laboratory access control and IT alerts (smart campus phase 3).
-- There is no door hardware yet, so every access event is simulated and labelled so. A denied
-- attempt can never be stored as a granted entry: the constraints below make that impossible.

-- Opening hours per laboratory, set by the administrator. Days use the campus week.
alter table spaces
  add column access_days text[] not null default '{sat,sun,mon,tue,wed,thu}',
  add column access_open_min int not null default 480 check (access_open_min between 0 and 1439),
  add column access_close_min int not null default 1200 check (access_close_min between 1 and 1440),
  add constraint access_hours_order check (access_open_min < access_close_min),
  add constraint access_days_valid check (access_days <@ array['sat','sun','mon','tue','wed','thu','fri']);

-- Access to one laboratory for one person, asked for by an instructor or given by the administrator.
-- valid_until null means permanent.
create table lab_access_grants (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces(id) on delete cascade,
  user_id uuid not null,
  status text not null check (status in ('requested','active','rejected','revoked')),
  reason text not null check (length(reason) between 5 and 1000),
  valid_from timestamptz not null default now(),
  valid_until timestamptz,
  requested_by uuid not null,
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  check (valid_until is null or valid_until > valid_from),
  check (status = 'requested' or decided_by is not null),
  check (status <> 'rejected' or decision_note is not null)
);
create index lab_access_grants_lookup_idx on lab_access_grants (user_id, space_id, status);
-- One open request per person and laboratory.
create unique index lab_access_one_request on lab_access_grants (user_id, space_id) where status = 'requested';

-- IT alerts raised by refused attempts. Repeated refusals for the same person and laboratory
-- within 15 minutes are grouped into one incident and raise its severity.
create table lab_incidents (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces(id) on delete cascade,
  user_id uuid,
  severity text not null check (severity in ('low','medium','high')),
  status text not null default 'open' check (status in ('open','acknowledged','investigating','resolved')),
  reason text not null,
  attempt_count int not null default 1 check (attempt_count >= 1),
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  assigned_to uuid,
  resolution text,
  resolved_by uuid,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  check (status <> 'resolved' or (resolution is not null and resolved_at is not null))
);
create index lab_incidents_open_idx on lab_incidents (status, severity, last_at desc);

create table lab_incident_notes (
  id bigserial primary key,
  incident_id uuid not null references lab_incidents(id) on delete cascade,
  author_id uuid not null,
  action text not null check (action in ('note','acknowledged','investigating','resolved','reopened')),
  text text,
  created_at timestamptz not null default now()
);
create index lab_incident_notes_idx on lab_incident_notes (incident_id, created_at);

-- Every attempt, allowed or refused. Append-only.
create table lab_access_attempts (
  id bigserial primary key,
  -- History is kept: a laboratory with recorded attempts cannot be deleted.
  space_id uuid not null references spaces(id) on delete restrict,
  user_id uuid,
  user_role text,
  user_department_id uuid,
  attempted_at timestamptz not null default now(),
  decision text not null check (decision in ('allowed','denied')),
  reason text not null,
  rule text not null,
  grant_id uuid references lab_access_grants(id),
  -- How the attempt reached us. Only simulated sources exist until door hardware is integrated;
  -- a verified physical event needs a new source and a migration, so it cannot be faked by a form.
  source text not null check (source in ('self_service_simulated','it_simulator')),
  verified_physical boolean not null default false check (verified_physical = false),
  -- A refusal can never become an entry.
  entry_recorded boolean not null default false,
  incident_id uuid references lab_incidents(id),
  actor_id uuid not null,
  check (decision = 'allowed' or entry_recorded = false),
  check (decision = 'denied' or grant_id is not null or rule in ('department','unrestricted'))
);
create index lab_access_attempts_space_idx on lab_access_attempts (space_id, attempted_at desc);
create index lab_access_attempts_user_idx on lab_access_attempts (user_id, attempted_at desc);

create or replace function lab_attempts_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'lab access attempts are append-only';
end $$;
create trigger lab_attempts_no_change before update or delete on lab_access_attempts
  for each row execute function lab_attempts_append_only();
