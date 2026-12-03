import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { noHorizontalOverflow } from './helpers';

const HEADING = '$ Insights.for_a_healthier_web();';

test.describe('Blog: the retro desktop', () => {
  test('types the heading, then filters, searches and opens articles', async ({ page }, testInfo) => {
    await page.goto('/blog');
    await expect(page.getByRole('heading', { name: HEADING })).toBeVisible();
    // Typed for real: the visible text is complete only after the typewriter has finished.
    await expect(page.locator('.w95-h1')).toContainText('healthier_web();', { timeout: 10_000 });
    await expect(page.locator('.w95-lede [aria-hidden="true"]')).toContainText('in the AI era.', { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('blog-desktop.png'), fullPage: true });

    const cards = page.locator('article.w95-card');
    await expect(cards).toHaveCount(7);

    await page.getByRole('group', { name: 'Filter by category' }).getByRole('button', { name: 'Debugging' }).click();
    await expect(cards).toHaveCount(1);
    await expect(page).toHaveURL(/cat=Debugging/);
    await page.getByRole('complementary', { name: 'Blog tools' }).getByRole('button', { name: /All posts/ }).click();
    await expect(cards).toHaveCount(7);

    await page.getByLabel('Search articles').fill('robots');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('robots.txt');
    await page.getByLabel('Search articles').fill('zzzz-no-match');
    await expect(page.getByText(/No posts match/)).toBeVisible();
    await page.getByRole('button', { name: 'Show all posts' }).click();
    await expect(cards).toHaveCount(7);

    await cards.first().getByRole('link', { name: /Read article/ }).click();
    await expect(page).toHaveURL(/\/blog\/whats-new-in-frisq$/);
    await expect(page.getByRole('heading', { level: 1, name: "What's New in FRISQ" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('blog-article.png'), fullPage: true });
    await page.getByRole('link', { name: /^Back to Product Updates/ }).click();
    await expect(page).toHaveURL(/cat=Product/);
    await expect(cards).toHaveCount(1);
  });

  test('menus, taskbar and window buttons work, and the rest of FRISQ is untouched', async ({ page }) => {
    await page.goto('/blog');
    await page.getByRole('button', { name: 'Go', exact: true }).click();
    await page.getByRole('link', { name: 'Scan history' }).click();
    await expect(page).toHaveURL(/\/history$/);
    await expect(page.getByRole('main')).toBeVisible();

    await page.goto('/blog');
    await page.getByRole('button', { name: 'Start' }).click();
    await page.getByRole('link', { name: 'Dashboard' }).last().click();
    await expect(page.getByRole('heading', { name: 'Scan. Fix. Detect.' })).toBeVisible();

    await page.goto('/blog');
    await page.getByRole('button', { name: 'Minimize window' }).click();
    await expect(page.getByText(/window is minimized/)).toBeVisible();
    await page.getByRole('toolbar', { name: 'Taskbar' }).getByRole('button', { name: 'Blog' }).click();
    await expect(page.getByRole('heading', { name: HEADING })).toBeVisible();
    await page.getByRole('button', { name: 'Maximize window' }).first().click();
    await expect(page.locator('.w95-win.is-max')).toBeVisible();

    await page.getByRole('button', { name: 'Close window and return to the dashboard' }).click();
    await expect(page.getByRole('heading', { name: 'Scan. Fix. Detect.' })).toBeVisible();
    await page.getByRole('button', { name: 'View', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Blog', exact: true }).first()).toBeVisible();
  });

  test('unknown articles get a helpful state, and the newsletter form is honest', async ({ page }) => {
    await page.goto('/blog/does-not-exist');
    await expect(page.getByRole('heading', { name: 'Article not found' })).toBeVisible();
    await page.getByRole('link', { name: 'Show all posts', exact: true }).click();
    await page.getByLabel('Email address').fill('me@example.com');
    await page.getByRole('button', { name: 'Subscribe' }).click();
    await expect(page.getByText(/sign-up isn't available yet/)).toBeVisible();
  });

  test('no serious or critical axe violations', async ({ page }) => {
    await page.goto('/blog');
    await expect(page.locator('.w95-lede [aria-hidden="true"]')).toContainText('in the AI era.', { timeout: 20_000 });
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(serious.map((v) => `${v.id}: ${v.help} :: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
  });

  test('respects reduced motion by showing the text at once', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto('/blog');
    await expect(page.locator('.w95-h1')).toContainText('healthier_web();', { timeout: 2_000 });
    await ctx.close();
  });
});

test.describe('@mobile Blog on a phone', () => {
  test('fits the screen, keeps touch targets usable and stays functional', async ({ page, isMobile }, testInfo) => {
    test.skip(!isMobile, 'phone project only');
    await page.goto('/blog');
    await expect(page.getByRole('heading', { name: HEADING })).toBeVisible();
    expect(await noHorizontalOverflow(page)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('blog-mobile.png'), fullPage: true });
    const tab = page.getByRole('group', { name: 'Filter by category' }).getByRole('button', { name: 'Debugging' });
    const box = await tab.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await tab.click();
    await expect(page.locator('article.w95-card')).toHaveCount(1);
    await page.locator('article.w95-card').getByRole('link', { name: /Read article/ }).click();
    expect(await noHorizontalOverflow(page)).toBe(true);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
});
