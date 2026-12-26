-- Speech-to-text on the server's own processor can take hours. A running job says every minute that it is
-- alive, so only one that really stopped is started again.
alter table jobs add column heartbeat_at timestamptz;
