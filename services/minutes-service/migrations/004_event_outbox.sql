-- Events waiting to reach the Smart Alarm system. A row is written in the same transaction as the
-- change it describes, and stays until the notification service has confirmed it.
create table event_outbox (
  id uuid primary key,
  seq bigserial not null unique,
  type text not null,
  body text not null,
  attempts int not null default 0,
  next_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  delivered_at timestamptz,
  dead_at timestamptz
);
create index event_outbox_due_idx on event_outbox (next_at) where delivered_at is null and dead_at is null;
