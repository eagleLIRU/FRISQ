import { expect, test } from '@playwright/test';

// Mock only the local bridge so validation and error placement can be tested without
// launching external scanners or accessing a user's files. Real Python API tests are separate.
test('local setup selects applicable checks and reports errors beside Start audit', async ({ page }) => {
  let starts = 0;
  await page.route('**/api/local/**', async route => {
    const endpoint = new URL(route.request().url()).pathname;
    if (endpoint.endsWith('/status')) return route.fulfill({ json: { local: true, version: 'test' } });
    if (endpoint.endsWith('/projects')) return route.fulfill({ json: { projects: [] } });
    if (endpoint.endsWith('/jobs') && route.request().method() === 'GET') return route.fulfill({ json: { jobs: [] } });
    if (endpoint.endsWith('/jobs') && route.request().method() === 'POST') {
      starts++;
      return route.fulfill({ status: 400, json: { error: { message: 'Project folder not found.' } } });
    }
    return route.fulfill({ status: 404, json: { error: { message: 'Unexpected test request' } } });
  });
  await page.goto('/local');
  await expect(page.getByText('Local service connected')).toBeVisible();
  const origin = page.getByLabel(/Running application origin \(optional\)/);
  const permission = page.getByRole('checkbox', { name: /I own this target/ });
  await page.getByText('Included checks', {exact:true}).first().click();
  const zap = page.getByRole('checkbox', { name: /OWASP ZAP/ });
  await page.getByLabel('Absolute project folder').fill('C:\\Projects\\fixture');
  await page.getByRole('button', { name: 'All applicable' }).click();
  await expect(zap).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Semgrep/ })).toBeChecked();
  await origin.fill('http://127.0.0.1:3000');
  await page.getByRole('button', { name: 'All applicable' }).click();
  await expect(zap).toBeChecked();
  await origin.fill('http://127.0.0.1:3000/login');
  await permission.check();
  await page.getByRole('button', { name: /Start audit/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: /enter only the address/ })).toBeVisible();
  await expect(origin).toHaveAttribute('aria-invalid', 'true');
  expect(starts).toBe(0);
  await origin.clear();
  await page.getByRole('button', { name: 'All applicable' }).click();
  await permission.check();
  await page.getByRole('button', { name: /Start audit/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Project folder not found.' })).toBeVisible();
  await expect(page.getByLabel('Absolute project folder')).toHaveAttribute('aria-invalid', 'true');
  expect(starts).toBe(1);
});
