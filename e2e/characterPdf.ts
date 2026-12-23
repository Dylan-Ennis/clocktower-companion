import { expect, type Page } from '@playwright/test';
import travellerCatalogue from '../src/data/characters/travellers.json';
import { charactersForScript } from '../src/lib/characters';

export async function expectCharacterPdf(page: Page, scriptName: string, pdfUrl: string, character: {
  name: string;
  scriptSize: number;
  scriptId: string;
  travellerEdition: string;
}) {
  // The local PDF fixture exercises the viewer without relying on the publisher's server.
  await page.route(pdfUrl, route => route.fulfill({
    path: 'e2e/fixtures/script-reference.pdf',
    contentType: 'application/pdf',
    headers: { 'access-control-allow-origin': '*' },
  }));
  const iconDirectory = `https://release.botc.app/resources/characters/${character.travellerEdition}`;
  await page.route(`${iconDirectory}/*.webp`, route => route.abort());

  await expect(page.getByRole('button', { name: /^Travellers/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Characters', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Characters', exact: true })).toBeVisible();
  const travellers = travellerCatalogue.filter(role => role.scriptId === character.scriptId);
  expect(travellers).toHaveLength(5);
  const travellerRows = page.getByRole('region', { name: 'Travellers', exact: true }).getByRole('listitem');
  await expect(travellerRows).toHaveCount(5);
  for (const [index, role] of travellers.entries()) {
    const row = travellerRows.nth(index);
    await expect(row).toContainText(role.name);
    await expect(row).toContainText(role.ability);
    await expect(row.locator('img')).toHaveAttribute('src', `${iconDirectory}/${role.id}.webp`);
  }

  const roles = page.getByRole('listitem');
  await expect(roles).toHaveCount(character.scriptSize + travellers.length);
  await expect(roles.getByRole('link')).toHaveCount(0);
  for (const role of charactersForScript(character.scriptId)) {
    const row = roles.filter({ has: page.getByRole('heading', { name: role.name, exact: true }) });
    await expect(row.getByText(role.abilityText, { exact: true })).toBeVisible();
    await expect(row.locator('img')).toHaveAttribute('src', `/role-icons/${character.scriptId}.svg#${role.id}`);
  }
  const gap = await roles.nth(1).evaluate(el => el.getBoundingClientRect().top - el.previousElementSibling!.getBoundingClientRect().bottom);
  expect(gap).toBeGreaterThanOrEqual(8);

  const search = page.getByRole('searchbox', { name: 'Find a role' });
  await search.fill(travellers[0].name);
  await expect(roles).toHaveCount(1);
  await expect(travellerRows.first()).toContainText(travellers[0].ability);

  await search.fill(character.name);
  await expect(roles).toHaveCount(1);
  const roleName = roles.getByRole('heading', { name: character.name, exact: true });
  const gameUrl = page.url();
  await roleName.click();
  await expect(page).toHaveURL(gameUrl);
  await expect(roleName).toBeVisible();

  await page.getByRole('button', { name: 'Script PDF', exact: true }).click();
  const viewer = page.getByRole('region', { name: `${scriptName} script PDF`, exact: true });
  const pane = viewer.getByRole('region', { name: 'Script page', exact: true });
  const canvas = viewer.getByRole('img', { name: `${scriptName} script PDF, page 1`, exact: true });
  await expect(canvas).toBeVisible();
  await expect.poll(() => canvas.evaluate(element => {
    if (!(element instanceof HTMLCanvasElement) || !element.width || !element.height) return false;
    const context = element.getContext('2d');
    const pixel = context?.getImageData(Math.floor(element.width / 2), Math.floor(element.height / 2), 1, 1).data;
    return Boolean(pixel && pixel[3] === 255 && pixel[2] > pixel[0] + 30);
  })).toBe(true);
  await expect(page.getByRole('listitem')).toHaveCount(0);
  await expect(viewer.getByRole('link')).toHaveCount(0);
  await expect(page).toHaveURL(gameUrl);

  const fitPage = (await canvas.boundingBox())!;
  const frame = (await pane.boundingBox())!;
  expect(Math.abs((fitPage.x + fitPage.width / 2) - (frame.x + frame.width / 2))).toBeLessThan(2);
  expect(Math.abs((fitPage.y + fitPage.height / 2) - (frame.y + frame.height / 2))).toBeLessThan(2);
  const pageWidth = async () => Math.round((await canvas.boundingBox())?.width ?? 0);
  await viewer.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect.poll(pageWidth).toBeGreaterThan(Math.round(fitPage.width));
  await viewer.getByRole('button', { name: 'Fit page', exact: true }).click();
  await expect.poll(pageWidth).toBe(Math.round(fitPage.width));

  await page.getByRole('button', { name: 'Roles', exact: true }).click();
  await expect(search).toHaveValue(character.name);
  await expect(roleName).toBeVisible();

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Characters', exact: true })).toBeVisible();
}
