import { expect, test } from '@playwright/test';
import { FIXTURE, openReport, startScan, terminalLog, waitForFinish } from './helpers';

test.describe('cancellation, interruptions and failures', () => {
  test('cancel is confirmed by the backend and keeps a partial report', async ({ page }, testInfo) => {
    await startScan(page, FIXTURE.big, 'Deep Scan');
    const log = terminalLog(page);
    await expect(log).toContainText('Inspecting /gen/');
    // Cancel only after one page has been saved, so the partial report has evidence to keep.
    await expect.poll(async () => ((await log.textContent()) ?? '').match(/Inspecting \/gen\//g)?.length ?? 0, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
    const cancel = page.getByRole('button', { name: 'Cancel scan' });
    await cancel.click();
    // The UI says "cancelling" first; "cancelled" only appears once the backend has confirmed it.
    await expect(log).toContainText('Cancellation requested');
    await waitForFinish(page, 30_000);
    await expect(page.getByTestId('completion-banner')).toContainText('Scan cancelled (confirmed by the backend)');
    await expect(page.getByRole('button', { name: /Cancel(ling)?/ })).toHaveCount(0);
    await expect(log).toContainText(/cancelled/i);
    await page.screenshot({ path: testInfo.outputPath('cancelled-terminal.png') });
    await openReport(page);
    await expect(page.getByText('Cancelled scan')).toBeVisible();
    await expect(page.getByText(/unfinished checks are marked as not tested/)).toBeVisible();
    await page.getByRole('tab', { name: /^Pages/ }).click();
    // The table renders after the tab switch; wait for a data row rather than counting immediately.
    await expect(page.getByRole('table').getByRole('row').nth(1)).toBeVisible();
  });

  test('a lost connection is retried, reported in the terminal, and the scan resumes', async ({ page, context }) => {
    await startScan(page, FIXTURE.big, 'Deep Scan');
    const log = terminalLog(page);
    await expect(log).toContainText('Inspecting /gen/');
    await context.setOffline(true);
    await expect(log).toContainText('Connection interrupted. Retrying', { timeout: 20_000 });
    await context.setOffline(false);
    // The server-side scan was checkpointed, so it picks up where it stopped and finishes.
    await waitForFinish(page, 90_000);
    await expect(page.getByTestId('completion-banner')).toContainText(/Audit finished with limits reached|Audit completed/);
  });

  test('a scan stopped by the page limit is clearly labelled partial', async ({ page }, testInfo) => {
    await startScan(page, FIXTURE.big, 'Deep Scan');
    await waitForFinish(page, 90_000);
    await expect(page.getByTestId('completion-banner')).toContainText('Audit finished with limits reached (partial report)');
    await openReport(page);
    await expect(page.getByText('Partial scan', { exact: true })).toBeVisible();
    await expect(page.getByText(/Page limit reached \(25 pages\)/)).toBeVisible();
    await page.getByText('Scope and limitations').click();
    await expect(page.getByText(/Only 25 of at least \d+ discovered pages were examined/)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('partial-overview.png'), fullPage: true });
  });

  test('a robots.txt that blocks everything is reported without crawling blocked pages', async ({ page }) => {
    await startScan(page, FIXTURE.blocked, 'Deep Scan');
    await waitForFinish(page, 60_000);
    await openReport(page);
    await page.getByRole('tab', { name: /^Findings/ }).click();
    await expect(page.getByRole('button', { name: /robots\.txt does not block the site from crawlers/ })).toBeVisible();
    await page.getByRole('tab', { name: /^Pages/ }).click();
    await expect(page.getByRole('table')).not.toContainText('/inner');
  });

  test('repeat scans of one site are rate limited with a clear message', async ({ page }) => {
    await startScan(page, FIXTURE.bare, 'Quick Scan');
    await page.goto('/?view=website');
    await page.getByLabel('Website URL').fill(FIXTURE.bare);
    await page.getByRole('button', { name: /Start scan/ }).click();
    await expect(page.getByRole('alert')).toContainText(/was just started/);
    await expect(page).toHaveURL(/\/\?view=website$/);
  });

  test('server and storage failures are reported, not swallowed', async ({ page }) => {
    await page.route('**/api/scans', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'storage_unavailable', message: 'FRISQ could not reach its database right now.' } }) }) : route.continue()));
    await page.goto('/?view=website');
    await page.getByLabel('Website URL').fill(FIXTURE.main);
    await page.getByRole('button', { name: /Start scan/ }).click();
    await expect(page.getByText('FRISQ could not reach its database right now.')).toBeVisible();
    await expect(page).toHaveURL(/\/\?view=website$/);
  });

  test('an unreachable API shows an offline status instead of an endless spinner', async ({ page }) => {
    await page.route('**/api/config', (route) => route.abort());
    await page.route('**/api/scans', (route) => route.abort());
    await page.goto('/?view=website');
    await expect(page.getByText('Server unreachable')).toBeVisible();
    await expect(page.getByText('Recent scans could not be loaded right now.')).toBeVisible();
    await expect(page.getByText('offline')).toBeVisible();
  });

  test('unknown scans and pages have helpful not-found states', async ({ page }) => {
    await page.goto('/scan/00000000-0000-4000-8000-000000000000');
    await expect(page.getByText('Scan not found')).toBeVisible();
    await page.goto('/definitely-not-a-page');
    await expect(page.getByText('That page does not exist')).toBeVisible();
  });

  test('another workspace cannot open a private report', async ({ browser }) => {
    const a = await browser.newContext({ baseURL: 'http://localhost:4173' });
    const pa = await a.newPage();
    const id = await startScan(pa, FIXTURE.spa, 'Quick Scan');
    await waitForFinish(pa);
    const b = await browser.newContext({ baseURL: 'http://localhost:4173' });
    const pb = await b.newPage();
    await pb.goto(`/scan/${id}`);
    await expect(pb.getByText('Scan not found')).toBeVisible();
    await a.close();
    await b.close();
  });
});
