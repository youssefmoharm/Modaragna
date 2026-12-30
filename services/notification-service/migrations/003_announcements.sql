-- News from the administration, shown on start pages until it expires.
create table announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 3 and 140),
  title_ar text,
  body text not null check (length(body) between 5 and 4000),
  body_ar text,
  -- Empty: everyone.
  audience text[] not null default '{}',
  important boolean not null default false,
  expires_on date,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  withdrawn_at timestamptz
);
create index announcements_live_idx on announcements (created_at desc) where withdrawn_at is null;
