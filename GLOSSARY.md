# Glossary

Terms that came up while building this project, one line each.

- **Benchmark:** a fixed test that many players (here, AI models) all take, so their results can be compared fairly.
- **Elo rating:** a single number for skill, worked out from who beat whom; a 400-point gap means the stronger side wins about 10 games in 11.
- **Sample size:** how many games (or other observations) a number is based on; small samples make a result unreliable.
- **Confidence interval:** the range a true value probably sits in, given the sample; wide intervals mean "we can't tell yet".
- **Statistically significant:** a difference big enough, for the sample size, that it is unlikely to be luck.
- **Win rate by setup:** how often a team wins when a given role or player count is in the game, compared with when it isn't.
- **Balance:** whether each team (or role) wins about as often as the designers intend, across all kinds of players.
- **Skill bracket:** a band of players of similar ability (Riot's Iron, Bronze and so on); balance can differ between brackets.
- **Data model:** the list of things an app records and how they link together (games, seats, roles, votes, deaths).
- **Ground truth:** the real answer the data can be checked against, such as who the Demon actually was.
- **Hypothesis:** a specific claim you can test with data, such as "the Poisoner is the strongest Minion".
- **Rules engine:** the part of a program that applies a game's rules automatically.
- **Regression:** something that used to work and was broken by a later change.
- **Schema:** the database's own list of tables and columns; the concrete form of the data model.
- **Telemetry:** data an app records automatically about what happened while it was used.
- **Default:** the setting something has when nobody chooses; most data ends up collected under the default.
- **Derived metric:** a number worked out from recorded data rather than recorded directly, such as "games played so far".
- **Data dictionary:** a document saying what every column in a dataset means, so someone new can use it without asking.
- **Margin of error:** how far the true value could be from a measured one, either way; it shrinks as the sample grows.
- **Statistical power:** the chance a study detects an effect that is really there; low power means real effects get missed.
- **Effect size:** how big a difference is (e.g. 15 points of win rate), as opposed to whether it is real.
- **Audit log:** a record of every action in order, kept so you can check later exactly what happened.
- **Edge case:** an unusual situation at the limits of the rules (the Poisoner dying mid-night) that ordinary use rarely hits but the code must still get right.
- **Regression test:** a test written for a bug you fixed, so the bug cannot come back unnoticed.
- **Backfill:** going back to correct or fill in old records after the way new ones are recorded has changed.
- **Game mode:** a setting chosen once per game that changes how it runs (here: in person or online).
- **Channel / DM:** a shared chat room (the town square) / a direct message only its members can read.
- **Access control:** the rules, enforced on the server, for who may read or change what (only members read a private chat).
- **Rate limit:** a cap on how often someone can do something (one message a second), so nobody can flood the chat.
- **Lazy evaluation:** working something out only when it is needed (the vote closes on the next look after the last turn ends) instead of running a timer.
- **Migration:** a script that changes the database's structure (new tables or columns), applied once, in order.
- **Conditional copy:** on-screen words that change with a setting (the day box reads differently in online games).
- **Unread indicator / badge:** a mark (the gold dot and glow) that shows a chat has messages you haven't looked at; "read state" is the record of what each person has seen.
- **Stale state:** a screen still showing an old situation (a button stuck "busy" from the last game) because the app kept the page's memory when you left it.
- **Navigation:** moving between screens; a Home button gives a fixed way back to the start without a reload.
