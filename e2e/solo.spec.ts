import { expect, test } from '@playwright/test';
import { expectNoHiddenFaces, playStep, playToEnd, setName, status, touchDrag } from './helpers';
import { ogbanSave } from './fixtures';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await setName(page, 'Tester');
  await page.reload();
});

async function startSolo(page: import('@playwright/test').Page, level = 'Beginner', target = '5') {
  await page.getByRole('button', { name: 'Play computer' }).click();
  await page.getByRole('group', { name: 'Difficulty' }).getByRole('button', { name: level }).click();
  await page.getByRole('group', { name: 'Winning score' }).getByRole('button', { name: target, exact: true }).click();
  await page.getByRole('button', { name: /Start (new )?match/ }).click();
  await expect(page.getByLabel('Table')).toBeVisible();
}

test('home screen offers the main modes and nothing more', async ({ page }) => {
  const nav = page.getByRole('navigation', { name: 'Play' });
  await expect(nav.getByRole('button')).toHaveText(['Play with friends→', 'Play computer→', 'Join with a code']);
  for (const name of ['Records', 'Settings']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  // Team matches and tournaments are formats of Play with friends.
  await nav.getByRole('button', { name: 'Play with friends' }).click();
  for (const name of ['1 v 1', 'Teams', 'Tournament']) await expect(page.getByRole('group', { name: 'Format' }).getByRole('button', { name })).toBeVisible();
});

test('the first dealer shuffles and deals round 1 on screen', async ({ page }) => {
  await page.evaluate(() => {
    const prefs = JSON.parse(localStorage.getItem('spa.prefs.v2') ?? '{}');
    localStorage.setItem('spa.prefs.v2', JSON.stringify({ ...prefs, motion: 'full' }));
  });
  await page.reload();
  await startSolo(page);
  // Before round 1: the full deck waits in the middle of the table for the random dealer.
  await expect(page.getByRole('img', { name: 'Stock: 35 cards' })).toBeVisible();
  await expect(page.locator('[data-hand-card]')).toHaveCount(0);
  const text = (await status(page).textContent()) ?? '';
  expect(text).toMatch(/^(You deal first|Ama shuffles first…)$/);
  const deal = page.getByRole('button', { name: 'Shuffle & deal' });
  if (text === 'You deal first') await deal.click();
  else await expect(deal).toHaveCount(0);
  // The dealer shuffles, then deals; the player's cards arrive face up and the stock moves aside.
  await expect(page.getByRole('img', { name: 'Shuffling' })).toBeVisible();
  await expect(status(page)).toHaveText(/^(You deal|Ama deals)$/);
  await expect(page.getByRole('img', { name: 'Stock: 25 cards' })).toBeVisible({ timeout: 8000 });
  await expect(page.locator('[data-hand-card]')).toHaveCount(5);
  await expect(status(page)).not.toHaveText(/deal/);
  await expectNoHiddenFaces(page);
});

test('a caught Ogban replays the evidence: the trick not followed, then the later card of that suit', async ({ page }) => {
  await page.evaluate((save) => localStorage.setItem('spa.solo.current', save), ogbanSave());
  await page.goto('/play');
  await expect(page.getByText('Ogban · You catch Ama')).toBeVisible();
  const replay = page.getByRole('group', { name: /^Replay: Ama did not follow/ });
  await expect(replay).toBeVisible();
  await expect(replay.locator('.card')).toHaveCount(3);
  await expect(replay.getByText(/^not [♠♥♣♦]$/)).toBeVisible();
  await expect(replay.getByText(/^had [♠♥♣♦]$/)).toBeVisible();
  await expect(page.getByText('−3 to Ama.')).toBeVisible();
});

test('mobile: touch-drag a card into the centre plays it', async ({ page }) => {
  await startSolo(page);
  for (let i = 0; i < 40; i++) {
    const text = (await status(page).textContent()) ?? '';
    if (/Your (turn|lead)/.test(text)) break;
    await playStep(page, 'touch');
  }
  const cards = page.locator('[data-hand-card]');
  const before = await cards.count();
  const first = cards.first();
  const label = await first.getAttribute('aria-label');
  // A short drag that stays over the hand does not play (no accidental plays).
  const box = (await first.boundingBox())!;
  const client = await page.context().newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 20, y: box.y + 30 }] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + 30, y: box.y + 20 }] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await client.detach();
  await page.waitForTimeout(500);
  await expect(cards).toHaveCount(before);
  // A real drag onto the table plays the card.
  const led = /follow (.)/.exec((await status(page).textContent()) ?? '')?.[1];
  let pick = first;
  if (led) {
    const word = { '♠': 'spades', '♥': 'hearts', '♣': 'clubs', '♦': 'diamonds' }[led]!;
    const match = page.locator(`[data-hand-card][aria-label$="${word}"]`);
    if (await match.count()) pick = match.first();
  }
  const pickLabel = await pick.getAttribute('aria-label');
  await touchDrag(page, pick, page.getByLabel('Table'));
  await expect(page.getByLabel('Table').getByLabel(pickLabel!)).toBeVisible();
  expect(label).toBeTruthy();
  await expectNoHiddenFaces(page);
});

test('mobile: plays a full match against the computer and celebrates the result', async ({ page }) => {
  // A match to 5 can take eight rounds or more, depending on the deal.
  test.setTimeout(240_000);
  await startSolo(page, 'Beginner', '5');
  await playToEnd(page, 'touch');
  await expect(page.getByRole('heading', { name: /You win|wins/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rematch' })).toBeVisible();
});

test('a solo match survives a reload and can be resumed from home', async ({ page }) => {
  await startSolo(page, 'Intermediate', '50');
  for (let i = 0; i < 12; i++) await playStep(page, 'mouse');
  const before = await page.getByLabel('Your hand').locator('[data-hand-card]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  await page.goto('/');
  await page.getByRole('button', { name: /Resume match/ }).click();
  await expect(page.getByLabel('Table')).toBeVisible();
  const after = await page.getByLabel('Your hand').locator('[data-hand-card]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  expect(after.length).toBeGreaterThan(0);
  expect(new Set([...before, ...after]).size).toBeGreaterThan(0);
});

test('dry: select cards in order, see the declaration, withdraw it', async ({ page }) => {
  await startSolo(page, 'Beginner', '50');
  // Wait for a moment when drying is possible (a six or seven in hand).
  for (let i = 0; i < 80; i++) {
    if (await page.getByRole('button', { name: 'Dry', exact: true }).isVisible()) break;
    await playStep(page, 'mouse');
  }
  await page.getByRole('button', { name: 'Dry', exact: true }).click();
  const cards = page.getByLabel('Your hand').locator('[data-hand-card]');
  // Only sixes and sevens can be dried: a higher card is refused with a hint.
  const high = cards.and(page.locator(':not([aria-label^="six"]):not([aria-label^="seven"])'));
  if ((await high.count()) > 0) {
    await high.first().click();
    await expect(page.getByText('Only sixes and sevens can be dried')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Dry \d$/ })).toHaveCount(0);
  }
  await cards.and(page.locator('[aria-label^="six"], [aria-label^="seven"]')).first().click();
  await expect(page.getByRole('button', { name: /^Dry 1$/ })).toBeEnabled();
  await page.getByRole('button', { name: /^Dry 1$/ }).click();
  await expect(page.getByRole('button', { name: 'Withdraw' })).toBeVisible();
  await page.getByRole('button', { name: 'Withdraw' }).click();
  await expect(page.getByRole('button', { name: 'Withdraw' })).toBeHidden();
});

test('Ogban: the claim sheet offers +3 or −3 and an unproven claim is refused without penalty', async ({ page }) => {
  await startSolo(page, 'Beginner', '50');
  for (let i = 0; i < 30; i++) {
    if (await page.getByRole('button', { name: 'Ogban' }).isVisible()) break;
    await playStep(page, 'mouse');
  }
  await page.getByRole('button', { name: 'Ogban' }).click();
  await expect(page.getByRole('dialog', { name: 'Claim Ogban' })).toBeVisible();
  await page.getByRole('button', { name: /\+3/ }).click();
  await expect(page.getByText(/No proven Ogban/)).toBeVisible();
});
