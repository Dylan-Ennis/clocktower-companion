-- A dawn card for seats with no info tonight ("Nothing new for you tonight.").
-- Its own file: a new enum value can't be used in the transaction that adds it.
alter type info_type add value if not exists 'nothing';
