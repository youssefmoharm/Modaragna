-- Smart Alarm. The rules' defaults live in the shared contracts; only what an administrator changed is stored.
create table alarm_rules (
  type text primary key,
  enabled boolean not null,
  severity text not null check (severity in ('low','medium','high','critical')),
  thresholds text,
  roles text[] not null,
  escalate_after_minutes int check (escalate_after_minutes between 1 and 10080),
  escalate_to text[] not null,
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  check (escalate_after_minutes is null or cardinality(escalate_to) > 0)
);

-- Every event received, once. The primary key is what makes a resent event harmless.
create table alarm_events (
  id uuid primary key,
  type text not null,
  source text not null,
  key text not null,
  phase text not null check (phase in ('raised','cleared')),
  body text not null,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  outcome text not null check (outcome in ('created','repeated','continued','cleared','below_threshold','rule_off','nothing_open')),
  alarm_id uuid
);
create index alarm_events_received_idx on alarm_events (received_at);

create table alarms (
  id uuid primary key default gen_random_uuid(),
  number bigserial not null unique,
  type text not null,
  key text not null,
  category text not null check (category in ('timetable','room','occupancy','maintenance','lab_access','system')),
  source text not null,
  severity text not null check (severity in ('low','medium','high','critical')),
  status text not null default 'detected' check (status in ('detected','active','acknowledged','investigating','resolved','closed')),
  -- Text parameters of the message; the words are looked up in the reader's language.
  params text not null default '{}',
  value real,
  building_id uuid,
  space_id uuid,
  place text,
  place_ar text,
  link text,
  simulated boolean not null default false,
  occurrences int not null default 1,
  assigned_team text check (assigned_team in ('administrator','facility_manager','it_administrator')),
  assigned_to uuid,
  informed text[] not null default '{}',
  escalation_level int not null default 0,
  next_escalation_at timestamptz,
  auto_resolve_at timestamptz,
  detected_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid,
  resolved_at timestamptz,
  resolved_by uuid,
  resolution text,
  closed_at timestamptz,
  closed_by uuid,
  updated_at timestamptz not null default now(),
  -- Resolved by a person (with words) or by the system when the condition ended.
  check ((status in ('resolved','closed')) = (resolved_at is not null)),
  check (resolved_by is null or resolution is not null)
);
-- One open alarm per condition: repeats join it. Two events arriving together cannot open two.
create unique index alarms_one_open_idx on alarms (type, key) where status not in ('resolved','closed');
create index alarms_list_idx on alarms (status, category, detected_at desc);
create index alarms_escalation_idx on alarms (next_escalation_at) where next_escalation_at is not null;

-- The history of each alarm. Append-only.
create table alarm_actions (
  id bigserial primary key,
  alarm_id uuid not null references alarms(id) on delete restrict,
  -- null: done by the system
  actor_id uuid,
  action text not null check (action in ('detected','notified','repeated','continued','acknowledged','investigating','noted','assigned','severity_changed','escalated','condition_cleared','resolved','closed','reopened')),
  from_status text,
  to_status text,
  detail text not null default '{}',
  text text,
  created_at timestamptz not null default now()
);
create index alarm_actions_alarm_idx on alarm_actions (alarm_id, id);
create or replace function alarm_actions_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'alarm_actions is append-only';
end $$;
create trigger alarm_actions_no_change before update or delete on alarm_actions
  for each row execute function alarm_actions_append_only();

-- Personal alarm settings. Critical alarms ignore them.
create table alert_settings (
  user_id uuid primary key,
  min_severity text not null default 'low' check (min_severity in ('low','medium','high')),
  muted_categories text[] not null default '{}',
  quiet_from text,
  quiet_to text,
  updated_at timestamptz not null default now(),
  check ((quiet_from is null) = (quiet_to is null))
);

-- A quiet notification waits in the inbox without popping up; its email waits until quiet hours end.
alter table notifications add column quiet boolean not null default false;
alter table notifications add column severity text;
alter table notifications add column email_state text not null default 'none' check (email_state in ('none','waiting','sent','failed'));
alter table notifications add column email_to text;
alter table notifications add column email_locale text;
alter table notifications add column email_due_at timestamptz;
alter table notifications add column email_attempts int not null default 0;
alter table notifications add column email_error text;
update notifications set email_state = 'sent' where emailed_at is not null;
create index notifications_email_idx on notifications (email_due_at) where email_state = 'waiting';

-- Results of the last health check of each service.
create table service_checks (
  service text primary key,
  ok boolean not null,
  failures int not null default 0,
  latency_ms int,
  last_ok_at timestamptz,
  checked_at timestamptz not null default now(),
  error text
);
