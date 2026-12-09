/**
 * Which chats have messages this phone hasn't looked at. `seen` maps each chat ('town' or a
 * private chat's id) to the last message id seen there. Only other people's messages count.
 */

type Msg = { id: string; conversationId: string | null; senderSeatNumber: number | null; kind: 'message' | 'private_notice' };

export const channelOf = (m: { conversationId: string | null }) => m.conversationId ?? 'town';

export function unreadChannels(messages: Msg[], seen: Record<string, string>, mySeatNumber: number | null): Set<string> {
  const unread = new Set<string>();
  const passed = new Set<string>(); // channels whose seen message has gone by, reading in order
  for (const m of messages) {
    const ch = channelOf(m);
    const seenHere = seen[ch];
    if (seenHere === undefined) passed.add(ch);
    if (passed.has(ch) && m.kind === 'message' && m.senderSeatNumber !== mySeatNumber) unread.add(ch);
    if (m.id === seenHere) { passed.add(ch); unread.delete(ch); }
  }
  return unread;
}
