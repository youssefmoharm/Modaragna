-- What the watch last reported per area or camera, so a condition is reported when it starts, grows or ends.
create table watch_state (
  type text not null,
  key uuid not null,
  fingerprint text not null,
  since timestamptz not null default now(),
  primary key (type, key)
);
