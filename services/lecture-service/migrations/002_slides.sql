-- Slides (PDF) can be uploaded in place of a recording.
alter table recordings drop constraint recordings_format_check;
alter table recordings add constraint recordings_format_check check (format in ('mp3','mp4','wav','m4a','pdf'));
