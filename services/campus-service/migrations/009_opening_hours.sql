-- When a building is open. Without hours a building has no limit, which is how every existing one stays.
alter table buildings
  add column open_days text[],
  add column open_min integer,
  add column close_min integer,
  add constraint buildings_hours_check check (
    (open_days is null and open_min is null and close_min is null)
    or (cardinality(open_days) between 1 and 7 and open_days <@ array['sat','sun','mon','tue','wed','thu','fri']
        and open_min between 0 and 1439 and close_min between 1 and 1440 and open_min < close_min)
  );
