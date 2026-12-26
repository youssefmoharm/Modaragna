-- The number of each person's access card, which laboratory door readers send. Letters and digits only, upper case.
alter table users add column card_number text unique check (card_number ~ '^[0-9A-Z]{4,32}$');
