import { expect, type APIRequestContext, type Page } from '@playwright/test';
import type { StView } from '../src/server/stView';

/** The Storyteller reads every row that asks for it, as Dawn is greyed out until they have. */
export async function understandAll(page: Page): Promise<void> {
  const unread = page.getByRole('button', { name: 'I understand', exact: true });
  for (let left = await unread.count(); left > 0; left = await unread.count()) {
    await unread.first().click();
    await expect.poll(() => unread.count()).toBeLessThan(left);
  }
  await expect(page.getByRole('button', { name: 'Dawn', exact: true })).toBeEnabled();
}

/** The same without the page, for a test that presses Dawn through the server. */
export async function understandAllByApi(request: APIRequestContext, api: string): Promise<void> {
  const { night } = await (await request.get(api + '/st')).json() as StView;
  for (const row of night?.rows ?? []) {
    if (row.kind !== 'character' || !row.review || row.review.done) continue;
    await expect(await request.post(api + '/st/understand', { data: { seatId: row.seatId, key: row.review.key } })).toBeOK();
  }
}
