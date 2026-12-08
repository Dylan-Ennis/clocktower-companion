import { expect, test } from '@playwright/test';

test('installing from a room link uses the main menu as the launch URL', async ({ request }) => {
  const response = await request.get('/join?code=ABCD');
  expect(response.ok()).toBeTruthy();
  const html = await response.text();
  expect(html).toMatch(/rel="manifest" href="\/manifest.json"/);
  expect(html).toContain('rel="apple-touch-icon"');
  expect(html).toContain('name="mobile-web-app-capable" content="yes"');

  const manifestResponse = await request.get('/manifest.json');
  expect(manifestResponse.ok()).toBeTruthy();
  const manifest = await manifestResponse.json();
  expect(manifest).toMatchObject({ id: '/', start_url: '/', scope: '/', display: 'standalone' });
  for (const icon of manifest.icons) {
    const response = await request.get(icon.src);
    expect(response.ok()).toBeTruthy();
    expect(response.headers()['content-type']).toContain('image/png');
  }

  const launch = await request.get(manifest.start_url);
  expect(await launch.text()).toContain('Join a game');
});
