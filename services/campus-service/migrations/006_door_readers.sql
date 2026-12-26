-- Card readers at laboratory doors. A reader proves itself with a private key (only a hash is kept) and
-- sends a card number; the platform answers whether the door may open.
create table lab_door_readers (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces(id) on delete cascade,
  label text not null check (length(label) between 1 and 80),
  key_hash text not null,
  active boolean not null default true,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);
create index lab_door_readers_space_idx on lab_door_readers (space_id);

-- A reader is the one physical source. Nobody is signed in at a door, so it has no actor; everything a
-- person triggers from the web app keeps one, and stays marked as not physical.
alter table lab_access_attempts
  add column reader_id uuid references lab_door_readers(id),
  alter column actor_id drop not null,
  drop constraint lab_access_attempts_source_check,
  drop constraint lab_access_attempts_verified_physical_check,
  add constraint lab_access_attempts_source_check check (source in ('self_service_simulated','it_simulator','door_reader')),
  add constraint lab_attempts_physical check (verified_physical = (source = 'door_reader')),
  add constraint lab_attempts_reader check ((source = 'door_reader') = (reader_id is not null)),
  add constraint lab_attempts_actor check (source = 'door_reader' or actor_id is not null),
  -- Only an unknown card has no person, and it never opens a door.
  add constraint lab_attempts_person check (user_id is not null or (decision = 'denied' and rule = 'unknown_card'));
