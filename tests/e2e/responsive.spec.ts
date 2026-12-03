import { expect, test } from '@playwright/test';
import { FIXTURE, noHorizontalOverflow, openReport, startScan, waitForFinish } from './helpers';

test.describe('@mobile responsive layouts', () => {
  test('every main screen fits a phone without horizontal scrolling', async ({ page }, testInfo) => {
    const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });

    await page.goto('/?view=website');
    await expect(page.getByRole('heading', { name: 'Scan. Fix. Detect.' })).toBeVisible();
    expect(await noHorizontalOverflow(page)).toBe(true);
    const start = page.getByRole('button', { name: /Start scan/ });
    const box = await start.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44); // touch target
    await shot('m-dashboard');

    await startScan(page, FIXTURE.main, 'Deep Scan');
    await expect(page.getByRole('log', { name: 'Scan event log' })).toContainText('Inspecting');
    expect(await noHorizontalOverflow(page)).toBe(true);
    await shot('m-terminal');
    await waitForFinish(page, 90_000);
    await openReport(page);
    expect(await noHorizontalOverflow(page)).toBe(true);
    await shot('m-overview');

    await page.getByRole('tab', { name: /^Findings/ }).click();
    await page.getByRole('button', { name: /Site is served over HTTPS|No broken internal links/ }).first().click();
    expect(await noHorizontalOverflow(page)).toBe(true);
    await shot('m-findings');
    await page.getByRole('button', { name: 'Select all eligible' }).click();

    await page.getByRole('tab', { name: /^Pages/ }).click();
    expect(await noHorizontalOverflow(page)).toBe(true);
    await shot('m-pages');

    await page.getByRole('button', { name: /Open AI Fix Studio/ }).click();
    await expect(page.getByTestId('prompt-editor')).toBeVisible();
    expect(await noHorizontalOverflow(page)).toBe(true);
    await shot('m-fix-studio');

    for (const [path, name] of [['/history', 'm-history'], ['/settings', 'm-settings']] as const) {
      await page.goto(path);
      await expect(page.getByRole('main')).toBeVisible();
      expect(await noHorizontalOverflow(page), path).toBe(true);
      await shot(name);
    }
  });
});

test.describe('desktop screenshots for visual review', () => {
  test('captures each screen at 1440x900', async ({ page }, testInfo) => {
    await startScan(page, FIXTURE.main, 'Deep Scan');
    await waitForFinish(page, 90_000);
    await page.screenshot({ path: testInfo.outputPath('d-terminal-done.png') });
    await openReport(page);
    await page.screenshot({ path: testInfo.outputPath('d-overview.png'), fullPage: true });
    await page.getByRole('tab', { name: /^Findings/ }).click();
    await page.getByRole('button', { name: /No broken internal links/ }).click();
    await page.getByRole('button', { name: 'Select all eligible' }).click();
    await page.screenshot({ path: testInfo.outputPath('d-findings.png'), fullPage: true });
    await page.getByRole('tab', { name: /^Pages/ }).click();
    await page.screenshot({ path: testInfo.outputPath('d-pages.png'), fullPage: true });
    await page.getByRole('tab', { name: 'All checks' }).click();
    await page.screenshot({ path: testInfo.outputPath('d-checks.png'), fullPage: true });
    await page.getByRole('tab', { name: 'Run log' }).click();
    await page.screenshot({ path: testInfo.outputPath('d-runlog.png') });
    await page.getByRole('tab', { name: /^Findings/ }).click();
    await page.getByRole('button', { name: 'Generate fix prompt' }).click();
    await expect(page.getByTestId('prompt-editor')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('d-fix-studio.png') });
    await page.goto('/history');
    await page.screenshot({ path: testInfo.outputPath('d-history.png') });
  });
});
