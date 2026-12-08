-- "Only two players left" now says how it happened: after the Demon's kill, or after an execution
-- (the wrong player voted out with three left). The plain 'final_two' stays for older games and
-- for any other way. Safe for the code that is live: it only adds values, and nothing uses them
-- until the new code does.
alter type win_reason add value if not exists 'final_two_by_kill';
alter type win_reason add value if not exists 'final_two_by_execution';
