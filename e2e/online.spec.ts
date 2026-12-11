import { expect, test, type Browser, type Page } from '@playwright/test';
import { expectNoHiddenFaces, playStep, setName } from './helpers';

async function player(browser: Browser, name: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const page = await ctx.newPage();
  await page.goto('/');
  await setName(page, name);
  await page.reload();
  return page;
}

test('two players: invite by code and link, play in real time, reconnect, finish and see records', async ({ browser }) => {
  // A full match, with a review and a deal between rounds.
  test.setTimeout(300_000);
  const host = await player(browser, 'Akosua');
  const guest = await player(browser, 'Kwesi');

  await host.getByRole('button', { name: 'Play with friends' }).click();
  await host.getByRole('group', { name: 'Winning score' }).getByRole('button', { name: '5', exact: true }).click();
  await host.getByRole('button', { name: 'Create room' }).click();
  const codeEl = host.getByLabel(/Room code/);
  await expect(codeEl).toBeVisible();
  const code = (await codeEl.textContent())!.trim();
  expect(code).toMatch(/^[A-Z0-9]{6}$/);
  await expect(host.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', new RegExp(`wa\\.me.*${code}`));

  // The guest follows the invitation link.
  await guest.goto(`/join/${code}`);
  await guest.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(host.getByText('Kwesi')).toBeVisible();
  await host.getByRole('button', { name: 'Start match' }).click();
  await expect(host.getByLabel('Table')).toBeVisible();
  await expect(guest.getByLabel('Table')).toBeVisible();

  // Play a few steps, then the guest reloads mid-match and resumes.
  for (let i = 0; i < 8; i++) {
    await playStep(host);
    await playStep(guest);
  }
  const handBefore = await guest.locator('[data-hand-card]').count();
  await guest.reload();
  await expect(guest.getByLabel('Table')).toBeVisible();
  await expect(guest.locator('[data-hand-card]')).toHaveCount(handBefore);
  await expectNoHiddenFaces(host);
  await expectNoHiddenFaces(guest);

  for (let i = 0; i < 500; i++) {
    const a = await playStep(host);
    const b = await playStep(guest);
    if (!a && !b) break;
  }
  await expect(host.getByRole('heading', { name: /You win|wins/ })).toBeVisible();
  await expect(guest.getByRole('heading', { name: /You win|wins/ })).toBeVisible();

  await host.goto('/records');
  await expect(host.getByText(/vs Kwesi/)).toBeVisible();
  await host.getByRole('button', { name: /Kwesi/ }).click();
  await expect(host.getByText('Head to head')).toBeVisible();
});

test('keyboard: cards can be focused and played with Enter', async ({ browser }) => {
  const page = await player(browser, 'Keys');
  await page.getByRole('button', { name: 'Play computer' }).click();
  await page.getByRole('button', { name: /Start (new )?match/ }).click();
  for (let i = 0; i < 40; i++) {
    const t = (await page.getByRole('status').first().textContent()) ?? '';
    if (/Your (turn|lead)/.test(t)) break;
    await playStep(page);
  }
  const t = (await page.getByRole('status').first().textContent()) ?? '';
  const follow = /follow (.)/.exec(t)?.[1];
  const word = follow ? { '♠': 'spades', '♥': 'hearts', '♣': 'clubs', '♦': 'diamonds' }[follow] : null;
  const cards = page.locator('[data-hand-card]');
  const target = word && (await page.locator(`[data-hand-card][aria-label$="${word}"]`).count()) ? page.locator(`[data-hand-card][aria-label$="${word}"]`).first() : cards.first();
  const label = await target.getAttribute('aria-label');
  const card = page.locator(`[data-hand-card][aria-label="${label}"]`);
  await card.focus();
  await page.keyboard.press('Enter');
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Table').getByLabel(label!)).toBeVisible();
  await expect(card).toHaveCount(0);
});
