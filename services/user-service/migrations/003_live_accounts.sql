-- Live installations: accounts can be imported in bulk. Their welcome emails are sent by a job a few
-- at a time, and stay pending until the mail server has accepted them.
alter table users add column welcome_pending boolean not null default false;
create index users_welcome_idx on users(created_at) where welcome_pending;
