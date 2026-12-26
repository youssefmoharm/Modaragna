-- Slides (PDF) can be uploaded in place of a recording; their text is read from the file.
alter table transcripts drop constraint transcripts_source_check;
alter table transcripts add constraint transcripts_source_check check (source in ('whisper','provided','simulated','slides'));
