import 'server-only';

/**
 * The doorbell: tells phones and the Storyteller "something changed, fetch your view".
 * It carries no data at all. Sent through Supabase Realtime's broadcast REST endpoint after
 * the change has been committed. Without Supabase settings it does nothing, and a failure
 * never fails the request: every screen also polls.
 */
export async function ring(
  channelKeys: string[],
  deps: { fetch?: typeof fetch; url?: string; serviceKey?: string } = {},
): Promise<void> {
  const url = (deps.url ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/+$/, '');
  const key = deps.serviceKey ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  const topics = [...new Set(channelKeys.filter(Boolean))];
  if (!url || !key || topics.length === 0) return;
  const doFetch = deps.fetch ?? fetch;
  try {
    const res = await doFetch(`${url}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messages: topics.map(topic => ({ topic, event: 'refresh', payload: {} })) }),
      // Routes wait for the ring after committing; a hung endpoint must not stall them.
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) console.warn('doorbell failed', res.status);
  } catch (err) {
    console.warn('doorbell failed', err instanceof Error ? err.message : 'unknown error');
  }
}
