-- Reports on rooms, attendance, the timetable, maintenance and smart alarms.
alter table reports drop constraint reports_type_check;
alter table reports add constraint reports_type_check
  check (type in ('utilization','rooms','attendance','timetable','maintenance','operations','energy','prediction_accuracy','privacy'));
