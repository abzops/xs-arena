// Sheets on a phone: Back closes the open sheet and stays on the page; closing with the X leaves no
// extra Back; a sheet opened right after another one closes stays open; a form opened from a link
// (Home → Add expense, ?new=1) does not come back after Back or a reload. From XS Gym's
// tests/ui/sheet.mjs (e4c864d). Runs on made-up data (tests/ui/mock.mjs answers every Supabase
// call): nothing signs in and nothing leaves the machine. Each check runs at 360x740, 820x1180, 1366x800.
// Usage: XS_CHROME=… node tests/ui/sheet.mjs <playwright> [base url, default http://localhost:4173/]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mockApi, centre } from './mock.mjs';

const [pw = 'playwright', base = 'http://localhost:4173/'] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pw);
const browser = await chromium.launch({ executablePath: process.env.XS_CHROME });
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('ok   ', name); } catch (e) { failed++; console.log('FAIL ', name, '—', e.message.split('\n')[0], e.actual ? JSON.stringify(e.actual).slice(0, 400) : ''); } };
const SIZES = [[360, 740], [820, 1180], [1366, 800]];
let size = SIZES[0];

async function open(slowBack = false) {
  const phone = size[0] < 720;
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, isMobile: phone, hasTouch: phone });
  // made-up centre, signed in, English, Full view
  await mockApi(ctx, { lang: 'en', view: 'full' });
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
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_FAILED|realtime|WebSocket/i.test(m.text())) errors.push(m.text()); });
  return { ctx, page, errors };
}
const s = `${base}s/${centre.slug}`;
// the More menu: tab bar on a phone, the side menu's More/Settings group is not a sheet, so phones only
const more = (page) => page.locator('nav.tabbar button[aria-haspopup="dialog"]');
const tap = (l) => (size[0] < 720 ? l.tap() : l.click());

const opener = (page) => page.locator('main button[aria-label="Add expense"]').first();
const heading = (page) => page.getByRole('heading', { level: 1 }).first().waitFor();

async function backAndX() {
  const { ctx, page, errors } = await open();
  await page.goto(`${s}/bills`); await heading(page);
  await page.goto(`${s}/expenses`); await heading(page);
  const sheet = page.getByRole('dialog');
  await tap(opener(page)); await sheet.waitFor(); await page.waitForTimeout(450);
  await page.goBack();
  await sheet.waitFor({ state: 'detached' });
  assert.match(page.url(), /\/expenses$/);
  // Closing with the X leaves nothing behind: one Back goes to the page before.
  await tap(opener(page)); await sheet.waitFor(); await page.waitForTimeout(450);
  await tap(sheet.getByRole('button', { name: 'Close' }));
  await sheet.waitFor({ state: 'detached' });
  await page.waitForTimeout(250);
  await page.goBack();
  await page.waitForURL(/\/bills$/);
  assert.deepEqual(errors, []);
  await ctx.close();
}

async function reopenRightAway() {
  const { ctx, page, errors } = await open(true);
  await page.goto(`${s}/expenses`); await heading(page);
  const sheet = page.getByRole('dialog');
  for (const gap of [60, 90, 110, 130, 160]) {
    await tap(opener(page)); await sheet.waitFor(); await page.waitForTimeout(450);
    await page.evaluate((ms) => new Promise((done) => {
      const button = document.querySelector('main button[aria-label="Add expense"]');
      new MutationObserver((_, o) => { if (document.querySelector('[role=dialog]')) return; o.disconnect(); setTimeout(() => { button.click(); done(); }, ms); }).observe(document.body, { childList: true, subtree: true });
      document.querySelector('[role=dialog] [data-close]').click();
    }), gap);
    await page.waitForTimeout(900);
    assert.equal(await sheet.count(), 1, `opened ${gap} ms later: closed by itself`);
    assert.match(page.url(), /\/expenses$/);
    await tap(sheet.getByRole('button', { name: 'Close' })); await sheet.waitFor({ state: 'detached' }); await page.waitForTimeout(400);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
}

// Home → Add expense (?new=1) → X → another page → Back → reload: the form must not come back.
async function linkUsedOnce() {
  const { ctx, page, errors } = await open();
  await page.goto(s); await heading(page);
  const sheet = page.getByRole('dialog');
  await tap(page.locator('a[href$="/expenses?new=1"]').first());
  await sheet.waitFor();
  assert.match(page.url(), /\/expenses$/, 'the link is still in the address while the form is open');
  await page.waitForTimeout(450);
  await tap(sheet.getByRole('button', { name: 'Close' })); await sheet.waitFor({ state: 'detached' }); await page.waitForTimeout(300);
  await page.goto(`${s}/bills`); await heading(page);
  await page.goBack(); await page.waitForURL(/\/expenses$/); await heading(page); await page.waitForTimeout(700);
  assert.equal(await sheet.count(), 0, 'the closed form came back after Back');
  await page.reload(); await heading(page); await page.waitForTimeout(700);
  assert.equal(await sheet.count(), 0, 'the closed form came back after reload');
  assert.match(page.url(), /\/expenses$/);
  assert.deepEqual(errors, []);
  await ctx.close();
}

try {
  for (const sz of SIZES) {
    size = sz;
    const at = `${sz[0]}x${sz[1]}`;
    await check(`${at} Back closes the open sheet and stays on the page; X leaves no extra Back`, backAndX);
    await check(`${at} a sheet opened right after another one closes stays open`, reopenRightAway);
    await check(`${at} Home → Add expense → X → other page → Back → reload: no form`, linkUsedOnce);
  }
} finally { await browser.close(); }
console.log(failed ? `${failed} FAILED` : 'ALL SHEET CHECKS OK');
process.exit(failed ? 1 : 0);
