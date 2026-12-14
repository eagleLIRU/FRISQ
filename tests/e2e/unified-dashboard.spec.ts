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
  await page.getByRole('link',{name:/Application Audit Discover/}).click();
  await expect(page.getByLabel('Target type')).toHaveValue('online');
  await expect(page.getByLabel('Application URL')).toBeVisible();
  await expect(page.getByRole('group',{name:'Select one objective'}).getByRole('radio',{name:'Full End-to-End Audit'})).toBeChecked();
  await expect(page.getByRole('checkbox',{name:/I own this target/})).not.toBeChecked();
  await page.getByLabel('Target type').selectOption('folder');
  await expect(page.getByLabel('Absolute project folder')).toBeVisible();
  await page.getByLabel('Target type').selectOption('runtime');
  await expect(page.getByLabel('Running application URL')).toBeVisible();
  await expect(page.getByLabel('Source folder (optional)')).toBeVisible();
  await page.getByRole('navigation',{name:'Main'}).getByRole('link',{name:'Projects'}).click();
  await expect(page.getByRole('heading',{name:'Registered projects'})).toBeVisible();
});

test('online application sends authorised URL directly to local audit API', async ({page}) => {
  let request: Record<string, unknown> | null = null;
  await page.route('**/api/local/**', route => {
    const p = new URL(route.request().url()).pathname;
    if (p.endsWith('/status')) return route.fulfill({json:{local:true,version:'test'}});
    if (p.endsWith('/projects')) return route.fulfill({json:{projects:[]}});
    if (p.endsWith('/jobs') && route.request().method()==='GET') return route.fulfill({json:{jobs:[]}});
    if (p.endsWith('/jobs') && route.request().method()==='POST') {
      request=route.request().postDataJSON() as Record<string, unknown>;
      return route.fulfill({status:400,json:{error:{message:'Synthetic stop after request capture.'}}});
    }
    return route.fulfill({status:404,json:{error:{message:'Unknown test route'}}});
  });
  await page.goto('/local?kind=online');
  await page.getByLabel('Application URL').fill('https://example.com');
  await page.getByRole('group',{name:'Select one objective'}).getByRole('radio',{name:'Specific functionality'}).check();
  await page.getByLabel('Additional instructions (optional)').fill('Review login.');
  await expect(page.getByRole('button',{name:/Start audit/})).toBeDisabled();
  await page.getByRole('checkbox',{name:/I own this target/}).check();
  await page.getByRole('button',{name:/Start audit/}).click();
  await expect(page.getByRole('alert').filter({hasText:'Synthetic stop after request capture.'})).toBeVisible();
  expect(request).toMatchObject({kind:'runtime',target:'https://example.com',environment:'production',authorized:true,tools:[],advanced:{intelligence_enabled:true,public_discovery_enabled:true,audit_objective:'Specific functionality',audit_instructions:'Review login.',allow_journey_mutations:false}});
});
