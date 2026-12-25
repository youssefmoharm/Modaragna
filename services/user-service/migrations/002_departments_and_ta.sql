-- Phase 1: academic departments, the teaching assistant role, and which courses a TA supports.

create table departments (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9-]{2,12}$'),
  name text not null,
  name_ar text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table users add column department_id uuid references departments(id) on delete restrict;
create index users_department_idx on users(department_id) where department_id is not null;

alter table users drop constraint users_role_check;
alter table users add constraint users_role_check
  check (role in ('student','instructor','teaching_assistant','administrator','facility_manager','it_administrator'));

-- A TA supports a course; they see its classes but cannot open attendance or labs on their own.
create table ta_assignments (
  course_id uuid not null references courses(id) on delete cascade,
  ta_id uuid not null references users(id) on delete cascade,
  assigned_by uuid references users(id),
  assigned_at timestamptz not null default now(),
  primary key (course_id, ta_id)
);
create index ta_assignments_ta_idx on ta_assignments(ta_id);

-- Only a teaching assistant can hold a TA assignment.
create or replace function ta_assignment_role_check() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from users where id = new.ta_id and role = 'teaching_assistant') then
    raise exception 'ta_assignments.ta_id must be a teaching assistant' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger ta_assignment_role before insert or update on ta_assignments
  for each row execute function ta_assignment_role_check();
