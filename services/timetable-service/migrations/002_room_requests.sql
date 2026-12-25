-- Room change and reservation requests (smart campus phase 2).
-- Rooms, courses and people live in other services, so they are referenced by id and checked by the service.

create table room_requests (
  id uuid primary key default gen_random_uuid(),
  -- Never repeats: the last tie-break when two requests have the same score and the same submission time.
  seq bigserial not null unique,
  requester_id uuid not null,
  requester_role text not null check (requester_role in ('instructor','teaching_assistant')),
  kind text not null check (kind in ('one_off','permanent')),
  session_id uuid references sessions(id) on delete set null,
  course_id uuid not null,
  current_room_id uuid,
  on_date date,
  weekday text not null check (weekday in ('sat','sun','mon','tue','wed','thu','fri')),
  start_min int not null check (start_min between 0 and 1439),
  end_min int not null check (end_min between 1 and 1440),
  expected_size int not null check (expected_size between 1 and 2000),
  room_kind text not null check (room_kind in ('classroom','laboratory','any')),
  requested_room_id uuid,
  preferred_building_id uuid,
  equipment text[] not null default '{}',
  reason_category text not null check (reason_category in ('too_small','room_unavailable','change_room','specific_room','equipment','other')),
  purpose text not null check (purpose in ('exam','lab','lecture','other')),
  emergency boolean not null default false,
  reason text not null check (length(reason) between 10 and 1000),
  notes text,
  priority int not null check (priority between 0 and 200),
  priority_detail jsonb not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','alternative_offered','cancelled')),
  offered_room_id uuid,
  assigned_room_id uuid,
  decision_note text,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (start_min < end_min),
  check (kind <> 'one_off' or on_date is not null),
  check (kind <> 'permanent' or on_date is null),
  check (status <> 'approved' or assigned_room_id is not null),
  check (status <> 'alternative_offered' or offered_room_id is not null),
  check (status <> 'rejected' or decision_note is not null)
);
create index room_requests_queue_idx on room_requests (status, priority desc, created_at, seq);
create index room_requests_requester_idx on room_requests (requester_id, created_at desc);

-- One-off bookings made by approved requests. Two bookings can never overlap in a room.
create table bookings (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null,
  request_id uuid not null unique references room_requests(id) on delete restrict,
  course_id uuid not null,
  on_date date not null,
  start_min int not null,
  end_min int not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  check (start_min < end_min),
  constraint no_booking_clash exclude using gist (room_id with =, on_date with =, int4range(start_min, end_min) with &&)
);
create index bookings_room_date_idx on bookings (room_id, on_date);

create or replace function weekday_of(d date) returns text language sql immutable as $$
  select (array['sun','mon','tue','wed','thu','fri','sat'])[extract(dow from d)::int + 1]
$$;

-- A booking and a weekly class can never share a room at the same time either. Both checks take the
-- same per-room lock, so two transactions cannot each see the room free and both write.
create or replace function booking_session_guard() returns trigger language plpgsql as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('room:' || new.room_id::text, 0));
  if tg_table_name = 'bookings' then
    if exists (select 1 from sessions s where s.room_id = new.room_id and s.weekday = weekday_of(new.on_date)
               and int4range(s.start_min, s.end_min) && int4range(new.start_min, new.end_min)) then
      raise exception 'booking overlaps a weekly class in this room' using errcode = 'exclusion_violation', constraint = 'no_booking_session_clash';
    end if;
  else
    if exists (select 1 from bookings b where b.room_id = new.room_id and b.on_date >= current_date and weekday_of(b.on_date) = new.weekday
               and int4range(b.start_min, b.end_min) && int4range(new.start_min, new.end_min)) then
      raise exception 'weekly class overlaps a booking in this room' using errcode = 'exclusion_violation', constraint = 'no_booking_session_clash';
    end if;
  end if;
  return new;
end $$;
create trigger bookings_guard before insert or update of room_id, on_date, start_min, end_min on bookings
  for each row execute function booking_session_guard();
create trigger sessions_booking_guard before insert or update of room_id, weekday, start_min, end_min on sessions
  for each row execute function booking_session_guard();
