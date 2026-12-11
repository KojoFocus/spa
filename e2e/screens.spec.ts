import { expect, test } from '@playwright/test';
import { playStep, setName } from './helpers';

// Visual snapshots for review: SCREENS=1 npx playwright test screens --project mobile
test.skip(!process.env.SCREENS, 'Set SCREENS=1 to capture review screenshots');

const out = (name: string) => `test-results/screens/${name}.png`;

test('capture key screens', async ({ page, browser }) => {
  await page.goto('/');
  await setName(page, 'Esi');
  await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('spa.prefs.v2') || '{}');
    localStorage.setItem('spa.prefs.v2', JSON.stringify({ ...p, motion: 'full', sound: false }));
  });
  await page.reload();
  await page.screenshot({ path: out('01-home') });
  await page.getByRole('button', { name: 'Play computer' }).click();
  await page.getByRole('group', { name: 'Winning score' }).getByRole('button', { name: '5', exact: true }).click();
  await page.screenshot({ path: out('02-setup') });
  await page.getByRole('button', { name: /Start/ }).click();
  await expect(page.getByLabel('Table')).toBeVisible();
  let summary = false;
  let midShot = false;
  for (let i = 0; i < 400; i++) {
    if (!midShot && (await page.getByLabel('Played cards').locator('.card').count()) >= 4) {
      await page.waitForTimeout(1200);
      await page.screenshot({ path: out('03-table-mid-round') });
      midShot = true;
    }
    if (!summary && (await page.getByRole('button', { name: /^(Deal|Shuffle & deal|Next round|Ready|Finish match)$/ }).first().isVisible())) {
      await page.waitForTimeout(400);
      await page.screenshot({ path: out('04-round-summary') });
      summary = true;
    }
    if (!(await playStep(page))) break;
  }
  await page.waitForTimeout(1500);
  await page.screenshot({ path: out('05-match-end') });

  await page.goto('/records');
  await page.waitForTimeout(800);
  await page.screenshot({ path: out('06-records') });
  await page.goto('/collection');
  await page.screenshot({ path: out('07-collection') });

  await page.goto('/');
  await page.getByRole('button', { name: 'Play with friends' }).click();
  await page.getByRole('group', { name: 'Format' }).getByRole('button', { name: 'Teams' }).click();
  await page.screenshot({ path: out('08-team-setup') });
  await page.getByRole('button', { name: 'Create room' }).click();
  await expect(page.getByLabel(/Room code/)).toBeVisible();
  await page.screenshot({ path: out('09-team-lobby') });
  void browser;
});
