-- Tickets that were in progress before technicians existed have nobody named on them. The rule that work in
-- progress needs a technician then refused every later change to them, also the one that marks a ticket as
-- late, which stopped the deadline check for all tickets. They go back to "reviewed": ready to be given to someone.
insert into maintenance_events (ticket_id, action, from_status, to_status)
  select id, 'reviewed', status, 'reviewed' from maintenance_tickets where status in ('assigned','in_progress') and technician_id is null;
update maintenance_tickets set status = 'reviewed', reviewed_at = coalesce(reviewed_at, now()), updated_at = now()
  where status in ('assigned','in_progress') and technician_id is null;
alter table maintenance_tickets validate constraint maintenance_has_technician;
