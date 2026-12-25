// Sheets on a phone: Back closes the open sheet and stays on the page; closing with the X leaves no
// extra Back; a sheet opened right after another one closes stays open. From XS Gym's tests/ui/sheet.mjs
// (fix/gym-sheet-back e4c864d), for Arena: it runs against a local build (vite preview) signed in as
// Xelorsoft's demo owner, and only opens and closes the More menu (nothing is written).
// Usage (as in XS Gym): XS_USER=… XS_PASS=… node tests/ui/sheet.mjs <playwright> [base url, default http://localhost:4173/]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const [pw = 'playwright', base = 'http://localhost:4173/'] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pw);
const slug = process.env.XS_SLUG ?? 'xs-arena-demo';
const browser = await chromium.launch({ executablePath: process.env.XS_CHROME });
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('ok   ', name); } catch (e) { failed++; console.log('FAIL ', name, '—', e.message.split('\n')[0]); } };

async function open(slowBack = false) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  // English, full view, and no plan-end popup in the way
  await ctx.addInitScript(() => { try { localStorage.setItem('xs-lang', 'en'); localStorage.setItem('xs-view', 'full'); } catch { /* */ } });
  if (slowBack) {
    // A slow phone: the browser answers a Back 60 ms late, but goes to the page that was below when it was asked.
    await ctx.addInitScript(() => {
      let pushes = 0; const push = History.prototype.pushState;
      History.prototype.pushState = function (...a) { pushes++; return push.apply(this, a); };
      History.prototype.back = function () { const at = pushes; setTimeout(() => this.go(-1 - (pushes - at)), 60); };
    });
  }
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}login`);
  await page.fill('input[type=email]', process.env.XS_USER);
  await page.fill('input[type=password]', process.env.XS_PASS);
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/s\//);
  return { ctx, page, errors };
}
const s = `${base}s/${slug}`;
const more = (page) => page.locator('nav.tabbar button[aria-haspopup="dialog"]');

try {
  await check('phone Back closes the open sheet and stays on the page', async () => {
    const { ctx, page, errors } = await open();
    await page.goto(`${s}/bills`); await page.getByRole('heading', { level: 1 }).first().waitFor();
    await page.goto(`${s}/bookings`); await page.getByRole('heading', { level: 1 }).first().waitFor();
    const sheet = page.getByRole('dialog');
    await more(page).tap(); await sheet.waitFor(); await page.waitForTimeout(450);
    await page.goBack();
    await sheet.waitFor({ state: 'detached' });
    assert.match(page.url(), /\/bookings$/);
    // Closing with the X leaves nothing behind: one Back goes to the page before.
    await more(page).tap(); await sheet.waitFor(); await page.waitForTimeout(450);
    await sheet.getByRole('button', { name: 'Close' }).tap();
    await sheet.waitFor({ state: 'detached' });
    await page.waitForTimeout(250);
    await page.goBack();
    await page.waitForURL(/\/bills$/);
    assert.deepEqual(errors, []);
    await ctx.close();
  });
  await check('a sheet opened right after another one closes stays open', async () => {
    const { ctx, page, errors } = await open(true);
    await page.goto(`${s}/bookings`); await page.getByRole('heading', { level: 1 }).first().waitFor();
    const sheet = page.getByRole('dialog');
    for (const gap of [60, 90, 110, 130, 160]) {
      await more(page).tap(); await sheet.waitFor(); await page.waitForTimeout(450);
      await page.evaluate((ms) => new Promise((done) => {
        const button = document.querySelector('nav.tabbar button[aria-haspopup="dialog"]');
        new MutationObserver((_, o) => { if (document.querySelector('[role=dialog]')) return; o.disconnect(); setTimeout(() => { button.click(); done(); }, ms); }).observe(document.body, { childList: true, subtree: true });
        document.querySelector('[role=dialog] [data-close]').click();
      }), gap);
      await page.waitForTimeout(900);
      assert.equal(await sheet.count(), 1, `opened ${gap} ms later: closed by itself`);
      assert.match(page.url(), /\/bookings$/);
      await sheet.getByRole('button', { name: 'Close' }).tap(); await sheet.waitFor({ state: 'detached' }); await page.waitForTimeout(400);
    }
    assert.deepEqual(errors, []);
    await ctx.close();
  });
} finally { await browser.close(); }
console.log(failed ? `${failed} FAILED` : 'ALL SHEET CHECKS OK');
process.exit(failed ? 1 : 0);
