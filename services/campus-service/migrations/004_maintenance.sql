-- Phase 6: maintenance tickets. Anyone on the teaching or operations staff can report a fault;
-- IT works the ticket through to a written resolution. History is kept, never deleted.
create table maintenance_tickets (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces(id) on delete restrict,
  equipment_id uuid references equipment(id) on delete restrict,
  title text not null check (length(title) between 3 and 140),
  description text not null check (length(description) between 5 and 2000),
  priority text not null check (priority in ('low','medium','high')),
  status text not null default 'open' check (status in ('open','in_progress','resolved')),
  reported_by uuid not null,
  assigned_to uuid,
  resolution text,
  resolved_by uuid,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'resolved') = (resolution is not null and resolved_at is not null))
);
create index maintenance_space_idx on maintenance_tickets (space_id, created_at desc);
create index maintenance_open_idx on maintenance_tickets (status) where status <> 'resolved';
