-- Late arrivals. A late student was there: every headcount counts them.
alter table records drop constraint records_status_check;
alter table records add constraint records_status_check check (status in ('present','late','absent'));
create index records_course_idx on records (course_id, occurrence_id);
create index occurrences_course_idx on occurrences (course_id, held_on);

-- Dates on which a weekly class is called off, sent by the Timetable service. No attendance is opened then.
create table cancelled_dates (
  session_id uuid not null,
  on_date date not null,
  primary key (session_id, on_date)
);
