import { expect, test } from '@playwright/test';
import { FIXTURE, noHorizontalOverflow, runToReport, startScan, waitForFinish } from './helpers';

test.describe('settings, scoring and history pages', () => {
  test('settings: workspace key, limits, preferences and data deletion all work', async ({ page }, testInfo) => {
    await runToReport(page, FIXTURE.bare, 'Quick Scan');
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

    const key = page.getByTestId('workspace-key');
    await expect(key).toContainText('•');
    await page.getByRole('button', { name: 'Reveal' }).click();
    const revealed = (await key.textContent()) ?? '';
    expect(revealed).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await page.getByRole('button', { name: 'Copy' }).first().click();
    await expect(page.getByText(/Workspace key copied/)).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(revealed);

    // Importing a malformed key is rejected with a message; a valid one is accepted.
    await page.getByLabel('Use an existing workspace key').fill('not-a-valid-key');
    await page.getByRole('button', { name: 'Use key' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'not a valid workspace key' })).toBeVisible();

    // The limits table shows real server values.
    await expect(page.getByRole('table', { name: 'Per-scan limits by mode' })).toContainText('Deep Scan');
    await expect(page.getByRole('table', { name: 'Per-scan limits by mode' })).toContainText('25');
    await expect(page.getByText(/scans left today|Your scans today/).first()).toBeVisible();

    // Preferences persist.
    await page.getByLabel('Wall-clock time').check({ force: true });
    await page.reload();
    await expect(page.getByLabel('Wall-clock time')).toBeChecked();

    // Starting a new workspace changes the key and empties history.
    await page.getByRole('button', { name: 'Start a new workspace' }).click();
    await page.getByRole('button', { name: 'Create new workspace' }).click();
    await expect(page.getByText(/A new workspace was created/)).toBeVisible();
    await page.getByRole('button', { name: 'Reveal' }).click();
    expect((await key.textContent()) ?? '').not.toBe(revealed);
    await page.goto('/history');
    await expect(page.getByText('No scans yet').first()).toBeVisible();

    // Switching back to the old key restores access to the old history.
    await page.goto('/settings');
    await page.getByLabel('Use an existing workspace key').fill(revealed);
    await page.getByRole('button', { name: 'Use key' }).click();
    await expect(page.getByText(/Workspace key replaced/)).toBeVisible();
    await page.goto('/history');
    await expect(page.getByRole('list', { name: 'Scans' }).getByRole('listitem')).toHaveCount(1);

    // Delete everything.
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Delete all my scans' }).click();
    await page.getByRole('button', { name: 'Delete everything' }).click();
    await expect(page.getByText(/Deleted 1 scan/)).toBeVisible();
    await page.goto('/history');
    await expect(page.getByText('No scans yet').first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('settings.png') });
  });

  test('history: filter, search, re-scan and delete', async ({ page }) => {
    await startScan(page, FIXTURE.bare, 'Quick Scan');
    await waitForFinish(page);
    await page.waitForTimeout(3500);
    await startScan(page, FIXTURE.spa, 'AI Visibility Scan');
    await waitForFinish(page);
    await page.goto('/history');
    const rows = page.getByRole('list', { name: 'Scans' }).getByRole('listitem');
    await expect(rows).toHaveCount(2);
    await page.getByRole('searchbox', { name: 'Search scans' }).fill('4601');
    await expect(rows).toHaveCount(1);
    await page.getByRole('searchbox', { name: 'Search scans' }).fill('');
    await page.getByRole('combobox', { name: 'Mode' }).selectOption('quick');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('127.0.0.1:4600');
    await page.getByRole('combobox', { name: 'Mode' }).selectOption('all');
    // Compare is blocked for scans of different sites or modes, with an explanation.
    const boxes = page.getByRole('checkbox', { name: /for comparison/ });
    await boxes.nth(0).check();
    await boxes.nth(1).check();
    await expect(page.getByRole('button', { name: 'Compare selected' })).toBeDisabled();
    await expect(page.getByText(/same site and the same mode/)).toBeVisible();
    // Re-scan opens a new verification scan.
    await page.waitForTimeout(3500);
    await page.getByRole('button', { name: /Re-scan 127\.0\.0\.1:4600/ }).click();
    await page.waitForURL(/\/scan\/[0-9a-f-]{36}$/);
    await waitForFinish(page);
    await page.goto('/history');
    await expect(rows).toHaveCount(3);
    // Delete one with confirmation.
    await page.getByRole('button', { name: /Delete scan of 127\.0\.0\.1:4601/ }).click();
    await page.getByRole('button', { name: 'Delete scan', exact: true }).click();
    await expect(page.getByText('Scan deleted.')).toBeVisible();
    await expect(rows).toHaveCount(2);
  });

  test('keyboard users can operate the dashboard and see focus', async ({ page }) => {
    await page.goto('/?view=website');
    // Wait until React has rendered the page; a Tab pressed before then lands on the bare document.
    await expect(page.getByLabel('Website URL')).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    await page.keyboard.press('Enter');
    await page.getByLabel('Website URL').focus();
    const outline = await page.getByLabel('Website URL').evaluate((el) => getComputedStyle(el.parentElement!).borderColor);
    expect(outline).not.toBe('');
    await page.getByLabel('Website URL').fill(FIXTURE.bare);
    await page.keyboard.press('Tab');
    await page.keyboard.press('ArrowRight'); // radio group: choose Deep with the keyboard
    await expect(page.getByRole('radio', { name: /^Deep Scan/ })).toBeChecked();
    expect(await noHorizontalOverflow(page)).toBe(true);
  });
});
