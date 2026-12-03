import { expect, type Page } from '@playwright/test';

export const FIXTURE = {
  main: 'http://127.0.0.1:4599/',
  bare: 'http://127.0.0.1:4600/',
  spa: 'http://127.0.0.1:4601/',
  blocked: 'http://127.0.0.1:4602/',
  big: 'http://127.0.0.1:4603/',
};

export type Mode = 'Quick Scan' | 'Deep Scan' | 'AI Visibility Scan';

/** Fills the dashboard form and starts a scan; resolves once the scan page has opened. */
export async function startScan(page: Page, url: string, mode: Mode = 'Quick Scan'): Promise<string> {
  await page.goto('/?view=website');
  await page.getByLabel('Website URL').fill(url);
  await page.getByRole('radio', { name: new RegExp(`^${mode}`) }).check({ force: true });
  await page.getByRole('button', { name: /Start scan/ }).click();
  await page.waitForURL(/\/scan\/[0-9a-f-]{36}$/);
  return page.url().split('/scan/')[1] as string;
}

export const terminalLog = (page: Page) => page.getByRole('log', { name: 'Scan event log' });

/** Waits for the terminal's completion banner (the backend reached a terminal state). */
export async function waitForFinish(page: Page, timeout = 60_000): Promise<void> {
  await expect(page.getByTestId('completion-banner')).toBeVisible({ timeout });
}

export async function openReport(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'View report' }).click();
  await expect(page.getByRole('tablist', { name: 'Report sections' })).toBeVisible();
}

export async function runToReport(page: Page, url: string, mode: Mode = 'Quick Scan'): Promise<string> {
  const id = await startScan(page, url, mode);
  await waitForFinish(page);
  await openReport(page);
  return id;
}

/** True when the page has no horizontal overflow (a common responsive defect). */
export async function noHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
}
