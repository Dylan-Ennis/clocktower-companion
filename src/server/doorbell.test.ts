import { ring } from '@/server/doorbell';

type Call = { url: string; init: RequestInit };
const fakeFetch = (respond: () => Promise<Response>) => {
  const calls: Call[] = [];
  const f = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return respond();
  }) as unknown as typeof fetch;
  return { f, calls };
};
const ok = () => Promise.resolve(new Response('{}', { status: 202 }));

describe('ring', () => {
  it('does nothing without Supabase settings', async () => {
    const { f, calls } = fakeFetch(ok);
    await ring(['a'], { fetch: f, url: '', serviceKey: '' });
    expect(calls).toHaveLength(0);
  });

  it('does nothing for an empty list', async () => {
    const { f, calls } = fakeFetch(ok);
    await ring([], { fetch: f, url: 'https://x.supabase.co', serviceKey: 'k' });
    expect(calls).toHaveLength(0);
  });

  it('broadcasts one refresh per distinct channel in a single request', async () => {
    const { f, calls } = fakeFetch(ok);
    await ring(['a', 'b', 'a'], { fetch: f, url: 'https://x.supabase.co/', serviceKey: 'secret' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://x.supabase.co/realtime/v1/api/broadcast');
    expect(calls[0].init.method).toBe('POST');
    // A hung Realtime endpoint must never stall Dusk or Dawn.
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    expect(calls[0].init.headers).toEqual({ apikey: 'secret', Authorization: 'Bearer secret', 'content-type': 'application/json' });
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      messages: [
        { topic: 'a', event: 'refresh', payload: {} },
        { topic: 'b', event: 'refresh', payload: {} },
      ],
    });
  });

  it('never throws when the request fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(ring(['a'], { fetch: fakeFetch(() => Promise.reject(new Error('down'))).f, url: 'https://x', serviceKey: 'secret' })).resolves.toBeUndefined();
    await expect(ring(['a'], { fetch: fakeFetch(() => Promise.resolve(new Response('', { status: 500 }))).f, url: 'https://x', serviceKey: 'secret' })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
    warn.mockRestore();
  });
});
