-- Calling off one date of a weekly class. The weekly class stays; the room is free on that date.
create table session_cancellations (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references sessions(id) on delete cascade,
  on_date date not null,
  reason text not null check (length(reason) between 5 and 500),
  cancelled_by uuid not null,
  created_at timestamptz not null default now(),
  restored_at timestamptz,
  restored_by uuid,
  check ((restored_at is null) = (restored_by is null))
);
create unique index session_cancellations_one_active on session_cancellations (session_id, on_date) where restored_at is null;
create index session_cancellations_date_idx on session_cancellations (on_date) where restored_at is null;

-- The history of the timetable also says why, and which date a cancellation was for.
alter table changes drop constraint changes_source_check;
alter table changes add constraint changes_source_check check (source in ('edit','simulation','delete','create','request','cancel','restore'));
alter table changes add column reason text, add column on_date date;
create index changes_session_idx on changes (session_id, id desc);
create index changes_at_idx on changes (changed_at desc);

-- Requests refused because the person may not use the room. Append-only, counted by the Smart Alarm.
create table refused_requests (
  id bigserial primary key,
  user_id uuid not null,
  room_id uuid,
  reason text not null,
  occurred_at timestamptz not null default now()
);
create index refused_requests_user_idx on refused_requests (user_id, occurred_at desc);

-- What the watch job last reported, so a condition is reported when it starts, changes or ends, not on every run.
create table watch_state (
  type text not null,
  key text not null,
  fingerprint text not null,
  since timestamptz not null default now(),
  primary key (type, key)
);

-- The guard between weekly classes and bookings now lets a booking use the room on a cancelled date.
create or replace function booking_session_guard() returns trigger language plpgsql as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('room:' || new.room_id::text, 0));
  if tg_table_name = 'bookings' then
    if exists (select 1 from sessions s where s.room_id = new.room_id and s.weekday = weekday_of(new.on_date)
               and int4range(s.start_min, s.end_min) && int4range(new.start_min, new.end_min)
               and not exists (select 1 from session_cancellations c where c.session_id = s.id and c.on_date = new.on_date and c.restored_at is null)) then
      raise exception 'booking overlaps a weekly class in this room' using errcode = 'exclusion_violation', constraint = 'no_booking_session_clash';
    end if;
  else
    if exists (select 1 from bookings b where b.room_id = new.room_id and b.on_date >= current_date and weekday_of(b.on_date) = new.weekday
               and int4range(b.start_min, b.end_min) && int4range(new.start_min, new.end_min)
               and not exists (select 1 from session_cancellations c where c.session_id = new.id and c.on_date = b.on_date and c.restored_at is null)) then
      raise exception 'weekly class overlaps a booking in this room' using errcode = 'exclusion_violation', constraint = 'no_booking_session_clash';
    end if;
  end if;
  return new;
end $$;

-- Bringing a class back is refused when somebody has booked its room meanwhile.
create or replace function cancellation_restore_guard() returns trigger language plpgsql as $$
declare s sessions%rowtype;
begin
  if old.restored_at is null and new.restored_at is not null then
    select * into s from sessions where id = new.session_id;
    perform pg_advisory_xact_lock(hashtextextended('room:' || s.room_id::text, 0));
    if s.weekday = weekday_of(new.on_date) and exists (select 1 from bookings b where b.room_id = s.room_id and b.on_date = new.on_date
        and int4range(b.start_min, b.end_min) && int4range(s.start_min, s.end_min)) then
      raise exception 'the room was booked for this date' using errcode = 'exclusion_violation', constraint = 'no_booking_session_clash';
    end if;
  end if;
  return new;
end $$;
create trigger session_cancellations_guard before update on session_cancellations for each row execute function cancellation_restore_guard();
