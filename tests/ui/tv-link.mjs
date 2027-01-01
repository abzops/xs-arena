// Settings → Add a TV on made-up data (tests/ui/mock.mjs). A wrong or old code comes back empty from
// the database (0037); the app must say so and not claim "TV linked". The right code links.
// Usage: XS_CHROME=… node tests/ui/tv-link.mjs <playwright> [base url, default http://localhost:4173/]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mockApi, centre } from './mock.mjs';

const [pw = 'playwright', base = 'http://localhost:4173/'] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pw);
const browser = await chromium.launch({ executablePath: process.env.XS_CHROME });
let failed = 0;
try {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  await mockApi(ctx, { lang: 'en', view: 'full' });
  const calls = [];
  // the database's answer: the screen id for 123456, nothing for any other code
  await ctx.route(/\/rest\/v1\/rpc\/tv_link/, async (route) => {
    const body = JSON.parse(route.request().postData() || '{}'); calls.push(body.p_code);
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(body.p_code === '123456' ? 'aaaaaaaa-aaaa-4aaa-8aaa-000000000123' : null) });
  });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}s/${centre.slug}/settings`);
  await page.getByRole('button', { name: 'Add TV' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.locator('input.num').fill('654321');
  await sheet.getByRole('button', { name: 'Link TV' }).click();
  await sheet.getByText('That code is wrong or has expired').waitFor();
  assert.equal(await page.getByText('TV linked').count(), 0, 'a wrong code must not show "TV linked"');
  assert.equal(await sheet.count(), 1, 'the sheet stays open to try again');
  await sheet.locator('input.num').fill('123456');
  await sheet.getByRole('button', { name: 'Link TV' }).click();
  await page.getByText('TV linked').waitFor();
  assert.deepEqual(calls, ['654321', '123456']);
  assert.deepEqual(errors, []);
  console.log('ok    wrong code: message, nothing linked; right code: linked');
  await ctx.close();
} catch (e) { failed++; console.log('FAIL ', e.message.split('\n')[0]); }
finally { await browser.close(); }
console.log(failed ? `${failed} FAILED` : 'ALL TV LINK CHECKS OK');
process.exit(failed ? 1 : 0);
