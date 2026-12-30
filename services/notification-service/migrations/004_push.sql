-- Push notifications: a copy of an alert on a person's own phone or computer, also while the site is closed.

-- One row per browser that a person turned push on in. The endpoint is an address at the browser maker's push
-- service; p256dh and auth are the browser's keys, so only that browser can read a message.
create table push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  browser text,
  system text,
  created_at timestamptz not null default now(),
  last_sent_at timestamptz,
  last_test_at timestamptz,
  error text
);
create index push_devices_user_idx on push_devices (user_id, created_at);

-- What still has to go to which device. Written together with the notification, so a restart loses nothing.
create table push_deliveries (
  notification_id uuid not null references notifications(id) on delete cascade,
  device_id uuid not null references push_devices(id) on delete cascade,
  locale text not null,
  state text not null default 'waiting' check (state in ('waiting','sent','skipped','failed')),
  due_at timestamptz not null,
  attempts int not null default 0,
  sent_at timestamptz,
  error text,
  primary key (notification_id, device_id)
);
create index push_deliveries_due_idx on push_deliveries (due_at) where state = 'waiting';
create index push_deliveries_device_idx on push_deliveries (device_id);

-- The key pair that tells push services who is sending. Made once on first use and shared by every replica.
-- A new pair would silently cut off every device, so it lives and is backed up with the devices.
create table push_keys (
  only_one boolean primary key default true check (only_one),
  public_key text not null,
  private_key text not null,
  created_at timestamptz not null default now()
);

-- Per type, like the email copy. On by default, because it only applies after turning push on for a device.
alter table preferences add column push boolean not null default true;
