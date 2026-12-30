-- Maintenance as a full workflow: reported, reviewed, assigned, in progress, resolved, closed.
-- Existing tickets keep their history: "open" becomes "reported", the rest keep their state.
create table technicians (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (length(full_name) between 2 and 120),
  full_name_ar text,
  trade text not null check (trade in ('electrical','air_conditioning','furniture','classroom_equipment','network','plumbing','lab_equipment','general')),
  phone text,
  -- A staff account in the user service, when the technician has one.
  user_id uuid unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table maintenance_tickets drop constraint maintenance_tickets_status_check;
alter table maintenance_tickets drop constraint maintenance_tickets_priority_check;
do $$ declare c text; begin
  -- The unnamed check that tied "resolved" to a resolution; closed tickets have one too.
  for c in select conname from pg_constraint where conrelid = 'maintenance_tickets'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%resolved_at%' loop
    execute format('alter table maintenance_tickets drop constraint %I', c);
  end loop;
end $$;
drop index if exists maintenance_open_idx;

update maintenance_tickets set status = 'reported' where status = 'open';

alter table maintenance_tickets
  alter column status set default 'reported',
  add column number bigserial not null,
  add column category text not null default 'general' check (category in ('electrical','air_conditioning','furniture','classroom_equipment','network','plumbing','lab_equipment','general')),
  add column safety text not null default 'none' check (safety in ('none','possible','danger')),
  add column affected_people int not null default 0 check (affected_people >= 0),
  add column disruption text not null default 'none' check (disruption in ('none','partial','stopped')),
  add column score int,
  -- How the score was made, as text: { factor, points }[]
  add column score_parts text,
  add column priority_changed boolean not null default false,
  add column technician_id uuid references technicians(id) on delete restrict,
  add column reviewed_at timestamptz,
  add column reviewed_by uuid,
  add column assigned_at timestamptz,
  add column started_at timestamptz,
  add column closed_at timestamptz,
  add column closed_by uuid,
  add column due_at timestamptz,
  -- When the present deadline started to run: the report, or the last reopening.
  add column clock_from timestamptz,
  add column due_warned_at timestamptz,
  add column overdue_alerted_at timestamptz,
  add column reopened_count int not null default 0,
  add constraint maintenance_number_unique unique (number),
  add constraint maintenance_status_known check (status in ('reported','reviewed','assigned','in_progress','resolved','closed')),
  add constraint maintenance_priority_known check (priority in ('low','medium','high','emergency')),
  add constraint maintenance_resolution_when_done check ((status in ('resolved','closed')) = (resolution is not null and resolved_at is not null)),
  add constraint maintenance_closed_when_closed check ((status = 'closed') = (closed_at is not null));

update maintenance_tickets set clock_from = created_at,
  due_at = created_at + case priority when 'high' then interval '24 hours' when 'medium' then interval '72 hours' else interval '168 hours' end;
alter table maintenance_tickets alter column clock_from set not null, alter column clock_from set default now(), alter column due_at set not null;

-- Work cannot be handed out or started without someone to do it. Not checked for tickets that were
-- already in progress before technicians existed; every later change to a ticket is checked.
alter table maintenance_tickets add constraint maintenance_has_technician
  check (status not in ('assigned','in_progress') or technician_id is not null) not valid;

create index maintenance_open_idx on maintenance_tickets (status, due_at) where status not in ('resolved','closed');
create index maintenance_reporter_idx on maintenance_tickets (reported_by, created_at desc);
create index maintenance_technician_idx on maintenance_tickets (technician_id) where status not in ('resolved','closed');

-- Every step, comment and change. Append-only.
create table maintenance_events (
  id bigserial primary key,
  ticket_id uuid not null references maintenance_tickets(id) on delete restrict,
  -- null: done by the system
  actor_id uuid,
  action text not null check (action in ('reported','reviewed','assigned','reassigned','started','resolved','closed','reopened','prioritised','commented','photo_added','overdue')),
  from_status text,
  to_status text,
  detail text not null default '{}',
  text text,
  -- Internal comments are for the people who work the tickets, not for the reporter.
  internal boolean not null default false,
  created_at timestamptz not null default now()
);
create index maintenance_events_ticket_idx on maintenance_events (ticket_id, id);
insert into maintenance_events (ticket_id, actor_id, action, to_status, created_at)
  select id, reported_by, 'reported', 'reported', created_at from maintenance_tickets order by created_at;
insert into maintenance_events (ticket_id, actor_id, action, to_status, text, created_at)
  select id, resolved_by, 'resolved', 'resolved', resolution, resolved_at from maintenance_tickets where status = 'resolved';
create or replace function maintenance_events_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'maintenance_events is append-only';
end $$;
create trigger maintenance_events_no_change before update or delete on maintenance_events
  for each row execute function maintenance_events_append_only();

-- Photos are few and small (4 of at most 3 MB each), so they live with the ticket and are in every backup.
create table maintenance_photos (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references maintenance_tickets(id) on delete restrict,
  content_type text not null check (content_type in ('image/jpeg','image/png','image/webp')),
  bytes bytea not null check (octet_length(bytes) between 1 and 3145728),
  added_by uuid not null,
  created_at timestamptz not null default now()
);
create index maintenance_photos_ticket_idx on maintenance_photos (ticket_id);

-- One reminder before a laboratory grant ends.
alter table lab_access_grants add column expiry_alerted_at timestamptz;
