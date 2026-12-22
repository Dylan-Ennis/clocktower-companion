import { expect, type Page } from '@playwright/test';

export async function expectCharacterPdf(page: Page, scriptName: string, pdfUrl: string, character: {
  name: string;
  rulesUrl: string;
  scriptSize: number;
}) {
  // The publisher's PDF is checked separately from this deterministic UI test.
  await page.route(pdfUrl, route => route.fulfill({ contentType: 'text/html', body: 'Script PDF fixture' }));

  await page.getByRole('button', { name: 'Characters', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Characters', exact: true })).toBeVisible();
  const roles = page.getByRole('listitem');
  await expect(roles).toHaveCount(character.scriptSize);
  const gap = await roles.nth(1).evaluate(el => el.getBoundingClientRect().top - el.previousElementSibling!.getBoundingClientRect().bottom);
  expect(gap).toBeGreaterThanOrEqual(8);

  const search = page.getByRole('searchbox', { name: 'Find a role' });
  await search.fill(character.name);
  await expect(roles).toHaveCount(1);
  const rules = page.getByRole('link', { name: `${character.name} rules (opens in a new tab)`, exact: true });
  await expect(rules).toHaveAttribute('href', character.rulesUrl);
  await expect(rules).toHaveAttribute('target', '_blank');

  await page.getByRole('button', { name: 'Script PDF', exact: true }).click();
  const viewer = page.getByTitle(`${scriptName} script PDF`, { exact: true });
  await expect(viewer).toBeVisible();
  await expect(viewer).toHaveAttribute('src', pdfUrl);
  await expect(page.getByRole('listitem')).toHaveCount(0);

  const pdf = page.getByRole('link', { name: `Open script PDF for ${scriptName} (opens in a new tab)` });
  await expect(pdf).toHaveAttribute('href', pdfUrl);
  await expect(pdf).toHaveAttribute('target', '_blank');

  await page.getByRole('button', { name: 'Roles', exact: true }).click();
  await expect(search).toHaveValue(character.name);
  await expect(rules).toBeVisible();

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Characters', exact: true })).toBeVisible();
}
