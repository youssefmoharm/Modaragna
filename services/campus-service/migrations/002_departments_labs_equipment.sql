-- Phase 1: department ownership, restricted laboratories, room availability and equipment.
-- department_id refers to users.departments; it lives in another service's schema, so the
-- service checks it on write instead of a foreign key.

alter table buildings add column department_id uuid;
create index buildings_department_idx on buildings(department_id) where department_id is not null;

alter table spaces add column department_id uuid;
alter table spaces add column restricted boolean not null default false;
alter table spaces add column status text not null default 'available' check (status in ('available','unavailable'));
alter table spaces add column unavailable_reason text;
alter table spaces add column status_changed_at timestamptz;
alter table spaces add constraint only_labs_restricted check (not restricted or kind = 'laboratory');
alter table spaces add constraint unavailable_has_reason check (status = 'available' or unavailable_reason is not null);
create index spaces_department_idx on spaces(department_id) where department_id is not null;

create table equipment (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9_-]{2,32}$'),
  name text not null,
  name_ar text,
  created_at timestamptz not null default now()
);

create table space_equipment (
  space_id uuid not null references spaces(id) on delete cascade,
  equipment_id uuid not null references equipment(id) on delete restrict,
  quantity int not null default 1 check (quantity between 1 and 500),
  primary key (space_id, equipment_id)
);
create index space_equipment_equipment_idx on space_equipment(equipment_id);
