-- Real people counters report over HTTPS with a private key per camera. Only a hash of the key is kept.
alter table cameras add column key_hash text;
alter table cameras add column key_created_at timestamptz;
