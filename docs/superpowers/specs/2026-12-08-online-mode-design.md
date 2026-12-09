# Online mode: phone voting, town square chat and private chats

Status: draft for approval, 2026-12-08.

## Why

The group wants to be able to play when they are not in one room. In person, the day stays out
loud (more fun at a table). Online, everything said by day is typed and every vote is cast on the
phone. Two further reasons from the user:

- **Data.** The app is a games-analytics portfolio project. Online games record every vote, in
  order and with timing, and every message, which the AI benchmarks (Clocktower Bench) analyse.
- **AI players later.** Eventually seats should be playable by AI agents (Claude, ChatGPT) to run
  benchmark-style tests. Not built now; online mode must not block it.

## Goals

1. The Storyteller picks **In person** or **Online** when creating a game. In person behaves
   exactly as today.
2. **Online: nominations from the phone.** A living player who hasn't nominated today taps
   Nominate and picks someone who hasn't been nominated today. Same rules as the Storyteller's
   nomination today; the Storyteller can still delete one, and still records the Virgin.
3. **Online: voting on the phone, around the circle.** The Storyteller starts the vote on a
   nomination. Voting starts with the seat after the nominee and goes clockwise. Each voter in turn
   gets Yes / No with **10 seconds**; tapping ends their turn at once; no tap counts as No. Dead
   players without their ghost vote are skipped; a dead player's Yes uses their ghost vote.
   Every phone, the Storyteller and the TV see each vote as it lands and whose turn it is.
   When the last voter is done the count is saved and "on the block" updates as today.
4. **Online: town square chat.** One public channel for the whole game. Players (alive or dead)
   can post by day; it is closed at night. The Storyteller can post at any time.
5. **Online: private chats.** A player starts a private chat with 1 or 2 other players, by day.
   Only its members can read it. The first message of a private chat each day puts a line in the
   town square for everyone: "Anna and Ben are talking privately." The Storyteller does not see
   the contents.
6. **Saved and sealed.** All messages are saved. Private messages are readable by no one but their
   members during the game; after the game ends they go into the "Download all data" export.
   Players joining an online game see one line saying so.
7. **Every vote is recorded** in online games (the "Every vote" level is forced on), with the time
   of each vote.

## Non-goals (now)

- AI players (a later project; see "Built so AI can join later").
- Voice, pictures, emoji reactions, editing or deleting messages, typing indicators, read receipts.
- Changing in-person games, the in-person vote logging default (on hold with the group), or night.
- Sounds or vibration on phones (standing rule: none).

## Anti-goals (would be a failure even if it works)

- Any private message visible to a non-member, the Storyteller included, before the game ends.
- Message text sent over the live signal (doorbell). It stays data-free.
- A vote that can be changed after the circle has passed it, or cast out of turn.
- Messages rendered as HTML (they are shown as plain text).

## Approaches considered

- **A. Through the app's server (chosen by the user).** Phones send to the server, which saves,
  checks who may see what, and rings the doorbell; phones fetch new messages. Rides on the existing
  4-second refresh, keeps DMs sealed by the server, and an AI can later use the same actions.
- B. Message text over Supabase Realtime: slightly faster, but anyone who learned a channel name
  could read DMs. Rejected.
- C. A hosted chat service: another account and costs, and DMs would sit outside the export.
  Rejected.

## How it works

### Data (one migration)

- `games.play_mode` `in_person | online`, default `in_person`. Online games get
  `logging_level = 'full'` and cannot switch it.
- `nominations.voting_started_at` (null until the Storyteller starts the vote) and
  `nominations.voting_closed_at`.
- `votes.voted_at` (null for votes the Storyteller entered by hand).
- `conversations (id, game_id, created_at)` and `conversation_members (conversation_id, player_id)`,
  2 or 3 members; the same set of members reuses its conversation.
- `chat_messages (id, game_id, phase, sender_player_id null = Storyteller, conversation_id null =
  town square, kind message | private_notice, body, created_at)`. Body 1–500 characters.

### The vote clock (pure rule, `src/lib/rules/voteClock.ts`)

Given the voting order, the start time, the taps so far (seat, yes/no, time) and "now", it returns
whose turn it is, when that turn ends, and every settled vote. A turn starts when the previous one
ends: at the previous voter's tap, or 10 seconds after the turn started. No timers on the server:
the state is worked out from timestamps whenever anyone reads or taps, and the votes (No for missed
turns) are written when the vote closes. Closing happens on the first read or tap after the last
turn ends.

### Screens

- **Create game:** an In person / Online choice.
- **Phone, online, by day:** tabs *Town square*, *Private*, and the current vote banner
  ("Your turn: Yes / No, 7 s") on top. Nominate button while it is allowed.
- **Storyteller, online:** the town square (read and post), private-chat notices, and
  "Start the vote" on each nomination; the hand-entry controls stay as a fallback.
- **TV:** shows the vote going around the circle; no chat.
- **Join, online game:** the one-line notice about saved private messages.

### Export

`chat_messages.csv` (one row per message: game, phase, time, sender, town square or private,
conversation id, members, text) and `votes.csv` gains `voted_at`. Only after the game has ended.
The export contains what players wrote: keep it out of git, like the rest.

### Safety

- Every chat and vote action checks the seat's token, the game's mode, the phase, membership and
  whose turn it is on the server.
- At most one message per second per seat, 500 characters.
- Messages are plain text.

### Built so AI can join later

Every player action (read the view, read messages, post, start a private chat, nominate, vote)
is an HTTP action authorised by the seat's token, with no screen-only logic. A future AI player
would call the same actions.

## Delivered in three pieces, each live on its own

1. Online mode, phone nominations, voting around the circle.
2. Town square chat.
3. Private chats, the notice, sealing and the export.

## Calls made without asking (correct if wrong)

- Phone nominations take effect at once; the Storyteller can delete one, rather than approve each.
- Votes are cast only in turn (no raising a hand early); the nominee votes last.
- One vote runs at a time; deleting a nomination mid-vote cancels its vote.
- The Storyteller can post in the town square at night; players cannot.
- No chat before the game starts.

## Left to the builder

Exact screen layout (following the existing phone sheets), names of routes and files, and test
structure.
