import { expect, test } from '@playwright/test';

test('unified dashboard routes and honest local tool availability', async ({page}) => {
  await page.route('**/api/local/**', route => {
    const p = new URL(route.request().url()).pathname;
    if (p.endsWith('/status')) return route.fulfill({json:{local:true,version:'test'}});
    if (p.endsWith('/tools')) return route.fulfill({json:{tools:[{tool:'frisq',available:true},{tool:'zap',available:false}]}});
    if (p.endsWith('/jobs')) return route.fulfill({json:{jobs:[]}});
    if (p.endsWith('/projects')) return route.fulfill({json:{projects:[]}});
    return route.fulfill({status:404,json:{error:{message:'Unknown test route'}}});
  });
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'Scan. Fix. Detect.'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Original FRISQ Located'})).toBeVisible();
  await expect(page.getByRole('link',{name:'ZAP Not located'})).toBeVisible();
  await page.getByRole('link',{name:/Website Scan Quick/}).click();
  await expect(page.getByLabel('Website URL')).toBeVisible();
  await page.getByRole('navigation',{name:'Main'}).getByRole('link',{name:'Dashboard'}).click();
  await page.getByRole('link',{name:/Running App Audit Test/}).click();
  await expect(page.getByLabel('Target type')).toHaveValue('runtime');
  await expect(page.getByRole('checkbox',{name:/I own this target/})).not.toBeChecked();
  await page.getByRole('navigation',{name:'Main'}).getByRole('link',{name:'Projects'}).click();
  await expect(page.getByRole('heading',{name:'Registered projects'})).toBeVisible();
});
