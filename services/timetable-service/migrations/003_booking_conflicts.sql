-- Phase 6: every refused allocation (the database found the room already taken) is kept,
-- so repeated conflicts on one room can be spotted. Append-only.
create table booking_conflicts (
  id bigserial primary key,
  room_id uuid not null,
  request_id uuid not null references room_requests(id) on delete restrict,
  on_date date,
  weekday text not null,
  start_min int not null,
  end_min int not null,
  occurred_at timestamptz not null default now()
);
create index booking_conflicts_room_idx on booking_conflicts (room_id, occurred_at desc);

create or replace function booking_conflicts_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'booking_conflicts is append-only';
end $$;
create trigger booking_conflicts_no_change before update or delete on booking_conflicts
  for each row execute function booking_conflicts_append_only();
