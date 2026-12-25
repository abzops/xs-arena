// Back from Razorpay on made-up data (tests/ui/mock.mjs). A fake billing server stands in for the
// arena-billing function and Razorpay: payments are 'created' until a test marks them paid at
// Razorpay; the 'check' action applies a paid one once (as apply_saas_payment does) and counts it.
// Checks: a reload during the check asks again; a payment confirmed after the 6 tries is found when
// the Plan page is opened later; a payment is applied once and "Payment received" shows once;
// Razorpay not answering the quiet check shows no error.
// Usage: XS_CHROME=… node tests/ui/payment.mjs <playwright> [base url, default http://localhost:4173/]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mockApi, centre, state } from './mock.mjs';

const [pw = 'playwright', base = 'http://localhost:4173/'] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pw);
const browser = await chromium.launch({ executablePath: process.env.XS_CHROME });
const plan = `${base}s/${centre.slug}/plan`;
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('ok   ', name); } catch (e) { failed++; console.log('FAIL ', name, '—', e.message.split('\n')[0], JSON.stringify({ a: e.actual, e: e.expected, server: { applied: server.applied, checks: server.checks } })); } };

// ---- the fake billing server ----
let server;
function reset() {
  server = { rows: {}, applied: {}, checks: {}, down: false };
  state.billing = ({ action, payment_id: id }) => {
    assert.equal(action, 'check');
    server.checks[id] = (server.checks[id] ?? 0) + 1;
    if (server.down) return { __status: 502, error: 'Razorpay did not answer' };
    const row = server.rows[id];
    if (!row) return { __status: 404, error: 'XS404: payment not found' };
    if (row.status === 'paid') return { status: 'paid', paid_until: row.period_end };
    if (row.atRazorpay === 'paid') {
      server.applied[id] = (server.applied[id] ?? 0) + 1;
      row.status = 'paid'; row.period_end = new Date(Date.now() + 41 * 864e5).toISOString();
      return { status: 'paid', paid_until: row.period_end };
    }
    if (row.atRazorpay === 'expired') { row.status = 'expired'; return { status: 'expired' }; }
    return { status: 'created' };
  };
  // the Plan page's query for unfinished payments: applies the page's own date filter, order and limit
  state.unfinished = (u) => {
    const since = (u.searchParams.get('created_at') ?? 'gte.1970').replace(/^gte\./, '');
    const limit = +(u.searchParams.get('limit') ?? 1000);
    assert.equal(u.searchParams.get('link_id'), 'not.is.null');
    assert.equal(u.searchParams.get('order'), 'created_at.desc');
    return Object.entries(server.rows).filter(([, r]) => r.status === 'created' && r.created_at >= since).map(([id, r]) => ({ id, created_at: r.created_at }))
      .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit);
  };
}
const pay = (id, minutesAgo = 5) => { server.rows[id] = { status: 'created', atRazorpay: 'created', created_at: new Date(Date.now() - minutesAgo * 60e3).toISOString() }; };
const ID = (n) => `aaaaaaaa-aaaa-4aaa-8aaa-00000000000${n}`;

async function open() {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  await mockApi(ctx, { lang: 'en', view: 'full' });
  // count every "Payment received" message the page shows, across reloads of this tab
  await ctx.addInitScript(() => {
    const seen = new WeakSet();
    new MutationObserver(() => {
      for (const el of document.querySelectorAll('body *')) {
        const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('');
        if (seen.has(el) || !/Payment received/.test(own)) continue;
        seen.add(el); sessionStorage.setItem('received', String(+(sessionStorage.getItem('received') ?? 0) + 1));
      }
    }).observe(document, { childList: true, subtree: true });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { ctx, page, errors };
}
const received = (page) => page.evaluate(() => +(sessionStorage.getItem('received') ?? 0));
const waitFor = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return; await new Promise((r) => setTimeout(r, 200)); } throw new Error('timed out'); };

try {
  await check('a reload during the check asks Razorpay again; paid shows once and is applied once', async () => {
    reset(); pay(ID(1));
    const { ctx, page, errors } = await open();
    await page.goto(`${plan}?billing=${ID(1)}&razorpay_payment_id=pay_x&razorpay_signature=sig`);
    await waitFor(() => (server.checks[ID(1)] ?? 0) >= 1);
    await page.waitForTimeout(300);
    assert.match(page.url(), new RegExp(`\\?billing=${ID(1)}$`), 'Razorpay fields leave, ?billing= stays while not final');
    await page.reload();                                   // owner reloads while the check runs
    await page.locator('[data-testid=plan-now]').waitFor();
    server.rows[ID(1)].atRazorpay = 'paid';                // UPI confirms a moment later
    await waitFor(() => !page.url().includes('billing='));
    await waitFor(async () => (await received(page)) === 1);
    assert.equal(server.applied[ID(1)], 1);
    const checks = server.checks[ID(1)];
    await page.reload(); await page.locator('[data-testid=plan-now]').waitFor(); await page.waitForTimeout(1500);
    assert.equal(await received(page), 1, '"Payment received" shows once only');
    assert.equal(server.checks[ID(1)], checks, 'not asked again once paid');
    assert.equal(server.applied[ID(1)], 1, 'applied once');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  await check('paid after the 6 tries: opening the Plan page later finds it, once', async () => {
    reset(); pay(ID(2));
    const { ctx, page, errors } = await open();
    await page.goto(`${plan}?billing=${ID(2)}`);
    await page.getByText('We have not received the payment yet').waitFor({ timeout: 25000 });
    assert.equal(server.checks[ID(2)], 6);
    assert.match(page.url(), /billing=/, 'not final: ?billing= stays so a reload checks again');
    server.rows[ID(2)].atRazorpay = 'paid';                // confirmed after the 6 tries
    await page.goto(plan);                                 // later, he opens the Plan page from the menu
    await waitFor(async () => (await received(page)) === 1);
    assert.equal(server.applied[ID(2)], 1);
    await page.goto(plan); await page.locator('[data-testid=plan-now]').waitFor(); await page.waitForTimeout(1500);
    assert.equal(await received(page), 1, 'shown once only');
    assert.equal(server.applied[ID(2)], 1, 'applied once');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  await check('the return check and the quiet check never apply one payment twice', async () => {
    reset(); pay(ID(3), 1); pay(ID(4), 60 * 24); server.rows[ID(3)].atRazorpay = 'paid';
    const { ctx, page, errors } = await open();
    await page.goto(`${plan}?billing=${ID(3)}`);
    await waitFor(() => !page.url().includes('billing='));
    await page.waitForTimeout(1500);
    assert.equal(server.applied[ID(3)], 1);
    assert.equal(server.checks[ID(3)], 1, 'the quiet check skips the payment the return check asks about');
    assert.equal(server.checks[ID(4)], 1, 'older unfinished payment asked about quietly');
    assert.equal(await received(page), 1);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  await check('only the newest 3 from the last 14 days are asked about', async () => {
    reset(); for (let n = 5; n <= 8; n++) pay(ID(n), n);
    let { ctx, page } = await open();
    await page.goto(plan); await page.locator('[data-testid=plan-now]').waitFor(); await page.waitForTimeout(1500);
    assert.deepEqual([5, 6, 7, 8].map((n) => server.checks[ID(n)] ?? 0), [1, 1, 1, 0], 'newest 3');
    await ctx.close();
    reset(); pay(ID(1), 2 * 1440); pay(ID(2), 15 * 1440);
    ({ ctx, page } = await open());
    await page.goto(plan); await page.locator('[data-testid=plan-now]').waitFor(); await page.waitForTimeout(1500);
    assert.deepEqual([server.checks[ID(1)] ?? 0, server.checks[ID(2)] ?? 0], [1, 0], '2 days old asked, 15 days old not');
    await ctx.close();
  });

  await check('Pay sends what the sheet shows; changed dates stop it and the sheet shows the new ones', async () => {
    reset();
    const old = { kind: 'new', start: '2026-12-31T18:29:59Z', end: '2027-01-31T18:29:59Z', list: 199900, credit: 0, cash: 199900, bonus_seconds: 0, months: 1,
      starts_at_payment: false, valid_until: '2027-01-02T18:30:00Z' };
    const fresh = { ...old, start: '2027-01-01T18:35:00Z', end: '2027-02-01T18:35:00Z', starts_at_payment: true, valid_until: '2027-01-03T18:30:00Z' };
    let now = old; const starts = [];
    state.quote = () => now;
    state.billing = (b) => {
      if (b.action !== 'start') return { status: 'created' };
      starts.push(b);
      const same = b.expect_start === now.start && b.expect_end === now.end && b.expect_amount === now.cash && b.expect_starts_at_payment === now.starts_at_payment;
      return same ? { payment_id: ID(9), url: `${base}razorpay-stand-in` } : { __status: 409, error: 'XS409: the dates or amount changed since this page opened. Please check them again.' };
    };
    const { ctx, page, errors } = await open();
    await ctx.route(`${base}razorpay-stand-in`, (r) => r.fulfill({ contentType: 'text/html', body: '<h1>Razorpay stand-in</h1>' }));
    await page.goto(plan); await page.locator('[data-testid=choose-growth]').click();
    await page.locator('[data-testid=pay-start]').waitFor();
    assert.match(await page.locator('[data-testid=pay-start]').innerText(), /31\sDec,\s11:59\spm/);
    now = fresh;                                     // midnight passed while the sheet was open
    await page.locator('[data-testid=pay-go]').click();
    await page.locator('[data-testid=pay-changed]').waitFor();
    assert.deepEqual([starts[0].expect_start, starts[0].expect_end, starts[0].expect_amount, starts[0].expect_starts_at_payment], [old.start, old.end, old.cash, false], 'Pay sends the dates and amount shown');
    await page.waitForFunction(() => /2 Feb 2027/.test(document.querySelector('[data-testid=pay-end]')?.textContent ?? ''));
    assert.equal(page.url(), plan, 'nothing charged, still on the Plan page');
    await page.locator('[data-testid=pay-go]').click();
    await page.waitForURL(/razorpay-stand-in/);
    assert.equal(starts.length, 2);
    assert.deepEqual([starts[1].expect_start, starts[1].expect_starts_at_payment], [fresh.start, true], 'the second Pay sends the new dates');
    state.quote = null;
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  await check('Razorpay not answering the quiet check shows no error', async () => {
    reset(); pay(ID(1)); server.down = true;
    const { ctx, page, errors } = await open();
    await page.goto(plan); await page.locator('[data-testid=plan-now]').waitFor();
    await waitFor(() => (server.checks[ID(1)] ?? 0) === 1);
    await page.waitForTimeout(800);
    assert.equal(await page.locator('.notice.bad, [role=alert]').count(), 0, 'no error message');
    assert.deepEqual(errors, []);
    await ctx.close();
  });
} finally { await browser.close(); }
console.log(failed ? `${failed} FAILED` : 'ALL PAYMENT RETURN CHECKS OK');
process.exit(failed ? 1 : 0);
