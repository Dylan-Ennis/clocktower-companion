-- Games for 3 or 4 players. They are not an official size (Trouble Brewing starts at 5), so the
-- app always saves them as practice games; this only lets the row exist.
alter table games drop constraint if exists games_player_count_check;
alter table games add constraint games_player_count_check check (player_count between 3 and 15);
