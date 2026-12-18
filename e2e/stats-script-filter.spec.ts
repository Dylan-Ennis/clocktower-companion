import { expect, test } from '@playwright/test';

const TB = 'trouble-brewing';
const BMR = 'bad-moon-rising';

test('the active script filter stays visible when its practice games are excluded', async ({ page }) => {
  await page.route('**/api/groups/TEST/stats*', async route => {
    const query = new URL(route.request().url()).searchParams;
    const includePractice = query.get('practice') === '1';
    const scriptId = query.get('script');
    const availableScriptIds = includePractice ? [BMR, TB] : [TB];
    const byScript = availableScriptIds
      .filter(id => scriptId === null || id === scriptId)
      .map(id => ({ scriptId: id, games: 1, goodWins: 1, evilWins: 0 }));

    await route.fulfill({ json: {
      group: { name: 'Script stats', groupCode: 'TEST' },
      includePractice, scriptId, availableScriptIds, isAdmin: false,
      totals: { games: byScript.length, goodWins: byScript.length, evilWins: 0 },
      byPlayerCount: [], byScript, byCharacter: [], byPlayer: [],
      players: {}, characters: {},
      scripts: { [TB]: 'Trouble Brewing', [BMR]: 'Bad Moon Rising' },
    } });
  });

  await page.goto('/stats/TEST');
  const practice = page.getByRole('checkbox', { name: 'Include practice games' });
  const scripts = page.getByRole('combobox', { name: 'Script' });
  await practice.check();
  await scripts.selectOption(BMR);
  await expect(scripts).toHaveValue(BMR);
  await practice.uncheck();

  await expect(page.getByText('No finished games yet.')).toBeVisible();
  await expect(scripts).toHaveValue(BMR);
  await scripts.selectOption('');
  await expect(page.getByRole('row', { name: /Trouble Brewing/ })).toBeVisible();
});
