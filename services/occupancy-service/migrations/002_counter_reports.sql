-- Live installations: the last number each people counter reported. One row per camera, replaced by
-- every report; the per-area history stays in counts. Like counts, it holds no person or image.
create table counter_reports (
  camera_id uuid primary key,
  people int not null check (people >= 0),
  reported_at timestamptz not null
);
