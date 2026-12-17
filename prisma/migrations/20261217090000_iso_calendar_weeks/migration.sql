-- "ScheduleWeek"."week" was labelled with a non-ISO formula that ran one week
-- ahead in years starting on a Friday or Saturday (all of 2027, most of 2028) and
-- skipped KW1. Recompute every label from the row's own date ("dd.MM.yy").
-- First of month + day offset: unlike to_date, an impossible day cannot raise.
UPDATE "ScheduleWeek"
SET "week" = 'KW' || EXTRACT(WEEK FROM (
  make_date(2000 + substr("date", 7, 2)::int, substr("date", 4, 2)::int, 1)
  + (substr("date", 1, 2)::int - 1)
))::int
WHERE "date" ~ '^[0-3][0-9]\.(0[1-9]|1[0-2])\.[0-9]{2}$';
