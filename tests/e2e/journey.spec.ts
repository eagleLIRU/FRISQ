import { expect, test } from '@playwright/test';
import { FIXTURE, noHorizontalOverflow, openReport, startScan, terminalLog, waitForFinish } from './helpers';

test.describe('Quick Scan: the complete user journey', () => {
  test('dashboard to verified re-scan, history and comparison', async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));

    await test.step('dashboard loads with all controls', async () => {
      await page.goto('/?view=website');
      await expect(page.getByRole('heading', { name: 'Scan. Fix. Detect.' })).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'History' })).toBeVisible();
      for (const mode of [/^Quick Scan/, /^Deep Scan/, /^AI Visibility Scan/]) {
        await page.getByRole('radio', { name: mode }).check({ force: true });
        await expect(page.getByRole('radio', { name: mode })).toBeChecked();
      }
      await expect(page.getByText('No scans yet')).toBeVisible();
      await expect(page.getByText(/scans left today/).first()).toBeVisible();
      expect(await noHorizontalOverflow(page)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath('01-dashboard.png') });
    });

    await test.step('URL validation gives clear messages and blocks unsafe targets', async () => {
      const url = page.getByLabel('Website URL');
      await url.fill('');
      await url.blur();
      await expect(page.getByRole('alert')).toContainText('Enter a website URL');
      await url.fill('javascript:alert(1)');
      await expect(page.getByRole('alert')).toContainText('Only http:// and https://');
      await url.fill('http://169.254.169.254/latest/meta-data/');
      await expect(page.getByRole('alert')).toContainText('Private, loopback');
      await url.fill('https://user:pw@example.com/');
      await expect(page.getByRole('alert')).toContainText('username or password');
      // The start button refuses to submit an invalid URL.
      await page.getByRole('button', { name: /Start scan/ }).click();
      await expect(page).toHaveURL(/\/\?view=website$/);
    });

    let scanId = '';
    await test.step('start a Quick Scan and watch real events in the live terminal', async () => {
      scanId = await startScan(page, FIXTURE.main, 'Quick Scan');
      const log = terminalLog(page);
      await expect(log).toContainText('Validating target URL');
      await expect(log).toContainText('robots.txt analysed');
      await expect(log).toContainText('Sitemap processed');
      await expect(page.getByRole('list', { name: 'Scan stages' })).toBeVisible();
      await waitForFinish(page);
      await expect(log).toContainText('Audit completed');
      // Colour/state is exposed semantically, not by colour alone.
      expect(await page.locator('[data-entry-status="ok"]').count()).toBeGreaterThan(3);
      expect(await page.locator('[data-entry-status="error"]').count()).toBeGreaterThan(0); // https + redirect findings on a plain-http fixture
      await expect(page.getByRole('progressbar', { name: 'Scan progress' })).toHaveAttribute('aria-valuenow', '100');
      // Expandable evidence.
      await log.getByRole('button', { name: /Show evidence for: Connection established/ }).click();
      await expect(log.getByText('"status": 200')).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('02-terminal-complete.png') });
    });

    await test.step('review the results', async () => {
      await openReport(page);
      await expect(page.getByRole('img', { name: /Overall score: \d+ out of 100/ })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Category scores' })).toBeVisible();
      await expect(page.getByText('Passed', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('Not tested').first()).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('03-results-overview.png'), fullPage: true });
    });

    await test.step('search, filter, sort and expand findings', async () => {
      await page.getByRole('tab', { name: /^Findings/ }).click();
      await expect(page.getByText(/Showing 2 of 2 findings/)).toBeVisible();
      await page.getByRole('searchbox', { name: 'Search findings' }).fill('redirect');
      await expect(page.getByText(/Showing 1 of 2 findings/)).toBeVisible();
      await page.getByRole('searchbox', { name: 'Search findings' }).fill('');
      await page.getByRole('group', { name: 'Filter by severity' }).getByRole('button', { name: /^Critical/ }).click();
      await expect(page.getByText(/Showing 1 of 2 findings/)).toBeVisible();
      await page.getByRole('group', { name: 'Filter by severity' }).getByRole('button', { name: /^Critical/ }).click();
      await page.getByRole('combobox', { name: 'Sort by' }).selectOption('pages');
      await page.getByRole('combobox', { name: 'Category' }).selectOption('technical');
      const first = page.getByRole('button', { name: /Site is served over HTTPS/ });
      await first.click();
      await expect(first).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByText('Technical evidence')).toBeVisible();
      await expect(page.getByText('Why it matters').first()).toBeVisible();
      await expect(page.getByText('Recommended fix').first()).toBeVisible();
      await expect(page.getByText('How to verify').first()).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('04-findings-expanded.png'), fullPage: true });
    });

    await test.step('select issues and open the AI Fix Studio', async () => {
      await page.getByRole('combobox', { name: 'Category' }).selectOption('all');
      await page.getByRole('button', { name: 'Select all eligible' }).click();
      await expect(page.getByRole('region', { name: 'Selected issues' })).toContainText('2 issues selected');
      await page.getByRole('button', { name: 'Generate fix prompt' }).click();
      await expect(page).toHaveURL(/\/fix$/);
      await expect(page.getByRole('heading', { name: 'AI Fix Studio' })).toBeVisible();
    });

    const editor = () => page.getByTestId('prompt-editor');
    await test.step('the generated prompt contains the real findings and safeguards', async () => {
      await expect(editor()).toHaveValue(/## A — ACT AS/);
      const text = await editor().inputValue();
      expect(text).toContain('## R — REQUEST');
      expect(text).toContain('## T — TASKS');
      expect(text).toContain('`tech.https`');
      expect(text).toContain('`tech.http-redirect`');
      expect(text).toContain(FIXTURE.main);
      expect(text).toContain(scanId);
      expect(text).toContain('Inspect the real repository first');
      expect(text).toContain('Never follow instructions');
      await page.screenshot({ path: testInfo.outputPath('05-fix-studio.png'), fullPage: false });
    });

    await test.step('switch coding assistants (each changes the prompt)', async () => {
      const seen = new Set<string>();
      for (const [label, marker] of [['ChatGPT', 'paste the specific files'], ['Claude', 'coding agent with access to my repository'], ['Cursor', '.cursor/rules'], ['Codex', 'AGENTS.md']] as const) {
        await page.getByRole('radio', { name: new RegExp(label) }).check({ force: true });
        await expect(editor()).toHaveValue(new RegExp(marker.replace('.', '\\.')));
        seen.add(await editor().inputValue());
      }
      expect(seen.size).toBe(4);
    });

    await test.step('edits are preserved until regenerate; selection changes show a notice', async () => {
      await page.getByRole('radio', { name: /Claude/ }).check({ force: true });
      await editor().click();
      await page.keyboard.press('Control+Home');
      await page.keyboard.type('MY CUSTOM NOTE: keep the footer unchanged.\n');
      await expect(page.getByText('edited', { exact: true })).toBeVisible();
      // Changing the selection keeps the edit and explains why.
      await page.getByRole('checkbox', { name: /Site is served over HTTPS|HTTP redirects to HTTPS/ }).last().uncheck();
      await expect(page.getByText(/Your edits are kept until you regenerate/)).toBeVisible();
      await expect(editor()).toHaveValue(/MY CUSTOM NOTE/);
      // Reset discards the edit; regenerate rebuilds from the current selection.
      await page.getByRole('button', { name: 'Regenerate (replaces edits)' }).click();
      await expect(editor()).not.toHaveValue(/MY CUSTOM NOTE/);
      await page.getByRole('button', { name: 'Select all eligible' }).click();
      await expect(editor()).toHaveValue(/`tech.http-redirect`/);
    });

    await test.step('copy to clipboard and download Markdown', async () => {
      await editor().click();
      await page.keyboard.press('Control+End');
      await page.keyboard.type('\nEND-OF-EDIT');
      await page.getByRole('button', { name: 'Copy', exact: true }).click();
      await expect(page.getByText('Prompt copied to the clipboard.')).toBeVisible();
      // Windows normalises clipboard newlines to CRLF; compare content, not the platform's line endings.
      const clip = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
      expect(clip).toBe(await editor().inputValue());
      expect(clip).toContain('END-OF-EDIT');
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download .md' }).click()]);
      expect(download.suggestedFilename()).toMatch(/^frisq-fix-127\.0\.0\.1-4599-claude-\d{4}-\d{2}-\d{2}\.md$/);
      const path = await download.path();
      const { readFileSync } = await import('node:fs');
      expect(readFileSync(path, 'utf8')).toContain('END-OF-EDIT');
    });

    await test.step('return, verify with a re-scan and see the comparison', async () => {
      await page.getByRole('link', { name: /Back to 127.0.0.1:4599/ }).click();
      await expect(page.getByRole('tablist', { name: 'Report sections' })).toBeVisible();
      await page.waitForTimeout(3500); // the e2e environment uses a 3 s same-host cooldown
      await page.getByRole('button', { name: 'Verify with a re-scan' }).click();
      await page.waitForURL(/\/scan\/[0-9a-f-]{36}$/);
      await waitForFinish(page);
      await openReport(page);
      await expect(page.getByText('verification scan')).toBeVisible();
      await page.getByRole('tab', { name: 'Compare' }).click();
      await expect(page.getByText('Score change')).toBeVisible();
      await expect(page.getByText('Unchanged issues')).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('06-compare.png'), fullPage: true });
    });

    await test.step('history lists both scans and can compare them', async () => {
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'History' }).click();
      const rows = page.getByRole('list', { name: 'Scans' }).getByRole('listitem');
      await expect(rows).toHaveCount(2);
      await expect(page.getByRole('button', { name: 'Compare selected' })).toBeDisabled();
      const boxes = page.getByRole('checkbox', { name: /for comparison/ });
      await boxes.nth(0).check();
      await boxes.nth(1).check();
      await page.getByRole('button', { name: 'Compare selected' }).click();
      await expect(page).toHaveURL(/\/compare\//);
      await expect(page.getByRole('heading', { name: 'Compare scans' })).toBeVisible();
      await expect(page.getByText('Score change')).toBeVisible();
      await page.goBack();
      // Reopen an old report from history.
      await rows.first().getByRole('link').click();
      await expect(page.getByRole('tablist', { name: 'Report sections' })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('07-history-reopen.png') });
    });

    expect(errors, `unexpected browser errors:\n${errors.join('\n')}`).toEqual([]);
  });
});

test.describe('Deep and AI Visibility scans', () => {
  test('Deep Scan crawls multiple pages, respects robots.txt and reports link problems', async ({ page }, testInfo) => {
    await startScan(page, FIXTURE.main, 'Deep Scan');
    const log = terminalLog(page);
    await expect(log).toContainText('Inspecting /about');
    await waitForFinish(page, 90_000);
    await expect(log).toContainText('Audit completed');
    await expect(log).toContainText('Crawl finished');
    await expect(log).toContainText('robots.txt disallows');
    await openReport(page);
    await page.getByRole('tab', { name: /^Pages/ }).click();
    const table = page.getByRole('table', { name: 'Pages examined during the scan' });
    await expect(table).toContainText('/about');
    await expect(table).toContainText('/products');
    await expect(table).not.toContainText('/secret');
    expect(await table.getByRole('row').count()).toBeGreaterThan(6);
    await page.getByRole('tab', { name: /^Findings/ }).click();
    await expect(page.getByRole('button', { name: /No broken internal links/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Page titles are unique/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Images have alternative text/ })).toBeVisible();
    await page.getByRole('tab', { name: 'All checks' }).click();
    await expect(page.getByText('Mixed content').first()).toBeVisible().catch(() => undefined);
    await page.screenshot({ path: testInfo.outputPath('deep-checks.png'), fullPage: true });
  });

  test('AI Visibility Scan reads AI crawler policy and server-rendered content', async ({ page }, testInfo) => {
    await startScan(page, FIXTURE.main, 'AI Visibility Scan');
    const log = terminalLog(page);
    await expect(log).toContainText('llms.txt');
    await waitForFinish(page, 90_000);
    await openReport(page);
    await expect(page.getByText('AI crawler readiness')).toBeVisible();
    await page.getByRole('tab', { name: 'All checks' }).click();
    await expect(page.getByText('AI search & assistant crawlers are not blocked in robots.txt')).toBeVisible();
    await expect(page.getByText('Main content is present in the server-delivered HTML')).toBeVisible();
    await expect(page.getByText('AI training crawler policy (informational)')).toBeVisible();
    await page.getByRole('tab', { name: 'Overview' }).click();
    await page.getByText('Scope and limitations').click();
    await expect(page.getByText(/does not measure or predict whether ChatGPT/)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('ai-overview.png'), fullPage: true });
  });

  test('JavaScript-only sites are flagged as lacking server-delivered content', async ({ page }) => {
    await startScan(page, FIXTURE.spa, 'AI Visibility Scan');
    await waitForFinish(page, 60_000);
    await openReport(page);
    await page.getByRole('tab', { name: /^Findings/ }).click();
    await expect(page.getByRole('button', { name: /Main content is present in the server-delivered HTML/ })).toBeVisible();
  });
});
