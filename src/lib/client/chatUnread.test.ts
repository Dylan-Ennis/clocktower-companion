import { channelOf, unreadChannels } from '@/lib/client/chatUnread';

const msg = (id: string, conversationId: string | null, senderSeatNumber: number | null, kind: 'message' | 'private_notice' = 'message') =>
  ({ id, conversationId, senderSeatNumber, kind });

describe('unreadChannels', () => {
  const messages = [msg('1', null, 2), msg('2', 'c1', 3), msg('3', null, null, 'private_notice'), msg('4', 'c1', 1), msg('5', 'c2', 4)];

  it('every channel with someone else\'s message is unread until seen', () => {
    expect(unreadChannels(messages, {}, 1)).toEqual(new Set(['town', 'c1', 'c2']));
  });

  it('a channel seen up to its last message is read', () => {
    expect(unreadChannels(messages, { town: '3', c1: '2' }, 1)).toEqual(new Set(['c2']));
  });

  it('my own messages and notices never make a channel unread', () => {
    expect(unreadChannels([msg('1', 'c1', 1), msg('2', null, null, 'private_notice')], {}, 1)).toEqual(new Set());
  });

  it('a new message after the one seen makes it unread again', () => {
    expect(unreadChannels([...messages, msg('6', 'c1', 3)], { town: '3', c1: '4', c2: '5' }, 1)).toEqual(new Set(['c1']));
  });

  it('names the town square "town"', () => {
    expect(channelOf(msg('1', null, 2))).toBe('town');
    expect(channelOf(msg('1', 'c9', 2))).toBe('c9');
  });
});
