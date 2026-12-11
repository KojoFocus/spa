import { expect, type Locator, type Page } from '@playwright/test';

/** Real touch drag through the Chrome DevTools Protocol (produces pointer events of type "touch"). */
export async function touchDrag(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  const client = await page.context().newCDPSession(page);
  const x0 = a.x + a.width / 2;
  const y0 = a.y + a.height / 2;
  const x1 = b.x + b.width / 2;
  const y1 = b.y + b.height / 2;
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
  for (let i = 1; i <= 12; i++) {
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + ((x1 - x0) * i) / 12, y: y0 + ((y1 - y0) * i) / 12 }] });
    await page.waitForTimeout(16);
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await client.detach();
}

export async function mouseDrag(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, a.y - 40, { steps: 5 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 10 });
  await page.mouse.up();
}

export const status = (page: Page) => page.getByRole('status').filter({ hasNotText: 'Reconnecting' }).first();

/**
 * Plays one step of a match from the table, the way a person would. Returns false when the match is over.
 * Uses the first legal card: same suit as the lead when held.
 */
export async function playStep(page: Page, drag: 'touch' | 'mouse' | 'tap' = 'mouse'): Promise<boolean> {
  if (await page.getByText(/^(You win|.* wins)$/).first().isVisible().catch(() => false)) {
    if (await page.getByRole('button', { name: /Rematch|Home/ }).first().isVisible()) return false;
  }
  // The opponent asked for a blind exchange: pick two of their face-down cards.
  const blind = page.getByRole('dialog', { name: 'Choose cards for the exchange' });
  if (await blind.isVisible().catch(() => false)) {
    await blind.getByRole('button', { name: 'Card 1', exact: true }).click();
    await blind.getByRole('button', { name: 'Card 2', exact: true }).click();
    await blind.getByRole('button', { name: 'Exchange these two' }).click();
    await page.waitForTimeout(400);
    return true;
  }
  for (const name of ['Finish match', 'Shuffle & deal', 'Deal', 'Next round', 'Ready', 'Keep hand']) {
    const b = page.getByRole('button', { name, exact: true });
    if (await b.isVisible().catch(() => false)) {
      await b.click();
      await page.waitForTimeout(400);
      return true;
    }
  }
  const text = (await status(page).textContent().catch(() => '')) ?? '';
  if (/Your (turn|lead)/.test(text)) {
    const follow = /follow (.)/.exec(text)?.[1];
    const cards = page.locator('[data-hand-card]');
    const n = await cards.count();
    let pick = cards.first();
    if (follow) {
      for (let i = 0; i < n; i++) {
        const label = (await cards.nth(i).getAttribute('aria-label')) ?? '';
        const suitWord = { '♠': 'spades', '♥': 'hearts', '♣': 'clubs', '♦': 'diamonds' }[follow];
        if (suitWord && label.endsWith(suitWord)) {
          pick = cards.nth(i);
          break;
        }
      }
    }
    const table = page.getByLabel('Table');
    if (drag === 'touch') await touchDrag(page, pick, table);
    else if (drag === 'mouse') await mouseDrag(page, pick, table);
    else {
      await pick.click();
      await pick.click();
    }
    await page.waitForTimeout(500);
    return true;
  }
  await page.waitForTimeout(300);
  return true;
}

export async function playToEnd(page: Page, drag: 'touch' | 'mouse' | 'tap' = 'mouse', maxSteps = 600) {
  for (let i = 0; i < maxSteps; i++) if (!(await playStep(page, drag))) return;
  throw new Error('Match did not finish');
}

export async function setName(page: Page, name: string) {
  await page.evaluate((n) => {
    const raw = localStorage.getItem('spa.prefs.v2');
    const prefs = raw ? JSON.parse(raw) : {};
    localStorage.setItem('spa.prefs.v2', JSON.stringify({ ...prefs, name: n, motion: 'reduced' }));
  }, name);
}

export async function expectNoHiddenFaces(page: Page) {
  // Opponent cards on the table edge are rendered face down: they carry no rank or suit in the DOM.
  const backs = page.locator('.card.face-down');
  const n = await backs.count();
  for (let i = 0; i < n; i++) await expect(backs.nth(i).locator('.card-face')).toHaveCount(0);
}
