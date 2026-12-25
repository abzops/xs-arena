// One check per layout fault QA found in b2aa2a7 (claude/qa-release-test-plan.md, "Arena release
// b2aa2a7"), on made-up data (tests/ui/mock.mjs) with Malayalam in Noto Sans Malayalam like a phone.
// Large text = root text 130%. Each check failed on b2aa2a7; the "f362731" ones are QA's next round.
// Usage: XS_CHROME=… node tests/ui/layout.mjs <playwright> [base url, default http://localhost:4173/]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mockApi, centre } from './mock.mjs';

const [pw = 'playwright', base = 'http://localhost:4173/'] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pw);
const browser = await chromium.launch({ executablePath: process.env.XS_CHROME });
const s = `${base}s/${centre.slug}`;
const LARGE = process.env.XS_LARGE || '130%'; // QA measures large text at 150% too: run with both
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('ok   ', name); } catch (e) { failed++; console.log('FAIL ', name, '—', e.message.split('\n')[0].slice(0, 300), e.actual ? JSON.stringify(e.actual).slice(0, 300) : ''); } };

async function open(path, { w, h, lang = 'en', view = 'full', large = false }) {
  const phone = w < 720;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: phone, hasTouch: phone });
  await mockApi(ctx, { lang, view });
  if (large) await ctx.addInitScript((size) => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = size; }), LARGE);
  const page = await ctx.newPage();
  await page.goto(`${s}/${path}`);
  await page.locator('main h1, main h2, main button').first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(700);
  return { ctx, page };
}

// Text inside each box matching sel: no line into the box's padding (1 px allowed): text that touches a
// tile's edge looks run out, and on a phone with a slightly wider font it is.
const outside = (page, sel, room = -1) => page.evaluate(([sel, room]) => {
  const bad = [];
  for (const box of document.querySelectorAll(sel)) {
    const b = box.getBoundingClientRect(), c = getComputedStyle(box);
    if (!b.width) continue;
    const l = b.left + parseFloat(c.borderLeftWidth) + parseFloat(c.paddingLeft) + room, r = b.right - parseFloat(c.borderRightWidth) - parseFloat(c.paddingRight) - room;
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent.trim()) continue;
      const rg = document.createRange(); rg.selectNodeContents(n);
      for (const q of rg.getClientRects()) if (q.width > 1 && (q.right > r || q.left < l)) { bad.push(`"${n.textContent.trim().slice(0, 30)}" ${Math.round(Math.max(q.right - r, l - q.left))} px out`); break; }
    }
    if (box.scrollWidth > box.clientWidth + 1 && getComputedStyle(box).overflowX !== 'visible') bad.push(`${sel} clips its text`);
  }
  return bad;
}, [sel, room]);
const tooWide = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
// A word drawn on two lines (a break inside the word).
const brokenWords = (page, sel) => page.evaluate((sel) => {
  const bad = [];
  for (const el of document.querySelectorAll(sel)) {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const re = /\S+/g; let m;
      while ((m = re.exec(n.textContent))) {
        const rg = document.createRange(); rg.setStart(n, m.index); rg.setEnd(n, m.index + m[0].length);
        const tops = new Set([...rg.getClientRects()].filter((q) => q.width > 1).map((q) => Math.round(q.top)));
        if (tops.size > 1) bad.push(m[0]);
      }
    }
  }
  return bad;
}, sel);
// Text lines of different elements lying over each other inside sel.
const overlaps = (page, sel) => page.evaluate((sel) => {
  const boxes = [];
  for (const root of document.querySelectorAll(sel)) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent.trim() || !n.parentElement.getClientRects().length) continue;
      const rg = document.createRange(); rg.selectNodeContents(n);
      for (const q of rg.getClientRects()) if (q.width > 2) boxes.push({ el: n.parentElement, q, t: n.textContent.trim().slice(0, 20) });
    }
  }
  const bad = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.el === b.el) continue;
    const w = Math.min(a.q.right, b.q.right) - Math.max(a.q.left, b.q.left), h = Math.min(a.q.bottom, b.q.bottom) - Math.max(a.q.top, b.q.top);
    if (w > 3 && h > 2) bad.push(`${a.t} / ${b.t} (${Math.round(h)} px)`);
  }
  return bad;
}, sel);

try {
  await check('3. Expenses, phone, large text: amounts stay in their boxes, page not too wide', async () => {
    const { ctx, page } = await open('expenses', { w: 360, h: 740, large: true });
    assert.deepEqual(await outside(page, '.tiles, .tiles .tile'), []);
    assert.ok((await tooWide(page)) <= 0, `page ${await tooWide(page)} px too wide`);
    await ctx.close();
  });
  for (const [w, h] of [[360, 740], [820, 1180]]) for (const lang of ['en', 'ml']) {
    await check(`4. What is free (Easy), ${w}, ${lang}, large text: long table names and "playing · time" fit their cells`, async () => {
      const { ctx, page } = await open('easy/free', { w, h, lang, view: 'easy', large: true });
      assert.deepEqual(await outside(page, '.ez-free-cell'), []);
      assert.deepEqual(await brokenWords(page, '.ez-free-cell b, .ez-free-cell > span:first-child'), [], 'a name broken inside a word');
      await ctx.close();
    });
  }
  await check('5. Easy Home, phone, Malayalam, large text: tile words stay in their tiles', async () => {
    const { ctx, page } = await open('', { w: 360, h: 740, lang: 'ml', view: 'easy', large: true });
    assert.deepEqual(await outside(page, '.ez-tile'), []);
    assert.deepEqual(await brokenWords(page, '.ez-tile b'), [], 'a tile word broken');
    await ctx.close();
  });
  await check('6. Plan table, phone, Malayalam, large text: "പരിധിയില്ല" fits the Pro column', async () => {
    const { ctx, page } = await open('plan', { w: 360, h: 740, lang: 'ml', large: true });
    // 1 px of room: QA's phone font is a little wider, and there the word was cut
    assert.deepEqual(await outside(page, '.plan-cmp td', 1), []);
    await ctx.close();
  });
  for (const view of ['easy', 'full']) {
    await check(`7. Side menu, laptop, Malayalam, large text, ${view} view: lines don't lie over each other`, async () => {
      const { ctx, page } = await open('', { w: 1366, h: 800, lang: 'ml', view, large: true });
      assert.deepEqual(await overlaps(page, '.sidebar'), []);
      await ctx.close();
    });
  }
  for (const large of [false, true]) {
    await check(`7. Floor designer, tablet, ${large ? 'large' : 'normal'} text: "Quick layout" can be tapped (nothing over it)`, async () => {
      const { ctx, page } = await open('designer', { w: 820, h: 1180, large });
      const quick = page.locator('.designer-bar button', { hasText: 'Quick layout' });
      await quick.waitFor();
      const free = await quick.evaluate((el) => { const r = el.getBoundingClientRect();
        return [[0.5, 0.5], [0.15, 0.5], [0.85, 0.5]].every(([fx, fy]) => el.contains(document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy))); });
      assert.ok(free, 'something lies over "Quick layout"');
      await ctx.close();
    });
  }
  await check('7. Floor designer, laptop, large text: "Custom" stays in the hall shape switch', async () => {
    const { ctx, page } = await open('designer', { w: 1366, h: 800, large: true });
    assert.deepEqual(await outside(page, '.segmented'), []);
    await ctx.close();
  });
  await check('small 1. Expenses, phone, large text: the month shows in full ("December 2026")', async () => {
    const { ctx, page } = await open('expenses', { w: 360, h: 740, large: true });
    const room = await page.locator('input[type=month]').evaluate((el) => {
      const c = getComputedStyle(el), cv = document.createElement('canvas').getContext('2d');
      cv.font = `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`;
      return el.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) - cv.measureText('December 2026').width - 1.3 * parseFloat(c.fontSize);
    });
    assert.ok(room >= 0, `${Math.round(-room)} px short`);
    await ctx.close();
  });
  for (const path of ['customers', 'team']) {
    await check(`small 4. ${path}, phone, large text: a long name is shown in full, never "…"`, async () => {
      const { ctx, page } = await open(path, { w: 360, h: 740, large: true });
      const cut = await page.evaluate(() => [...document.querySelectorAll('.item .title')].filter((el) => {
        const c = getComputedStyle(el); return c.textOverflow === 'ellipsis' || el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 1; }).map((el) => el.textContent));
      assert.deepEqual(cut, []);
      assert.deepEqual(await brokenWords(page, '.item .title'), [], 'a name broken inside a word');
      await ctx.close();
    });
  }
  await check('Floor, phone: a long table name ("Championship Table") is not cut', async () => {
    const { ctx, page } = await open('floor', { w: 360, h: 740 });
    const cut = await page.evaluate(() => [...document.querySelectorAll('.fslot .slot-name')].filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 3).map((el) => el.textContent));
    assert.deepEqual(cut, []);
    await ctx.close();
  });
  await check('Booking calendar, phone, large text: game names are not broken ("Snooke / r")', async () => {
    const { ctx, page } = await open('bookings', { w: 360, h: 740, large: true });
    await page.locator('.bkc-name b').first().waitFor();
    assert.deepEqual(await brokenWords(page, '.bkc-name b'), []);
    await ctx.close();
  });
  // ---- QA f362731 ----
  for (const lang of ['en', 'ml']) for (const [w, h] of [[360, 740], [820, 1180], [1366, 800]]) for (const yearly of [false, true]) {
    await check(`Plan page and pay sheet, ${w}, ${lang}, ${yearly ? 'yearly' : 'monthly'}, large text: page not too wide, words stay in cards and buttons`, async () => {
      const { ctx, page } = await open('plan', { w, h, lang, large: true });
      if (yearly) await page.locator('.plan-head .segmented button').nth(1).click();
      await page.waitForTimeout(300);
      assert.ok((await tooWide(page)) <= 0, `page ${await tooWide(page)} px too wide`);
      assert.deepEqual(await outside(page, '.plan-tier, .plan-tier .btn'), []);
      await page.locator('.plan-tier.growth .btn').click();
      await page.locator('[data-testid=pay-go]').waitFor();
      assert.deepEqual(await outside(page, '[data-testid=pay-go], .pay-dates > div'), []);
      await ctx.close();
    });
  }
  await check('Side menu, laptop, large text: the centre name is shown in full', async () => {
    const { ctx, page } = await open('', { w: 1366, h: 800, large: true });
    assert.ok(await page.locator('.sidebar .gym-block strong').evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && getComputedStyle(el).textOverflow !== 'ellipsis'));
    await ctx.close();
  });
  for (const lang of ['en', 'ml']) for (const theme of ['light', 'dark']) for (const size of ['130%', '150%']) {
    await check(`f362731-2. Side menu, laptop, Easy view, ${lang}, ${theme}, text ${size}: every icon whole, no words past the edge`, async () => {
      const { ctx, page } = await open('', { w: 1366, h: 800, lang, view: 'easy', large: true });
      await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, size);
      for (let i = 0; i < 3 && !(await page.locator('.sidebar button .nav-value').textContent()).toLowerCase().includes(theme); i++) await page.locator('.sidebar button:has(.nav-value)').click();
      await page.waitForTimeout(200);
      const bad = await page.evaluate(() => [...document.querySelectorAll('.sidebar a svg, .sidebar button svg')].filter((el) => el.getBoundingClientRect().width < Number(el.getAttribute('width')) - 0.5).map((el) => `${el.parentElement.textContent}: ${el.getBoundingClientRect().width.toFixed(1)} px`));
      assert.deepEqual(bad, []);
      assert.deepEqual(await outside(page, '.sidebar a, .sidebar button'), []);
      await ctx.close();
    });
  }
  for (const [w, h] of [[360, 740], [1366, 800]]) for (const lang of ['en', 'ml']) {
    await check(`f362731-1. What is free (Easy), ${w}, ${lang}, normal text: "Championship" is not broken`, async () => {
      const { ctx, page } = await open('easy/free', { w, h, lang, view: 'easy' });
      await page.locator('.ez-free-cell b', { hasText: 'Championship' }).first().waitFor();
      assert.deepEqual(await brokenWords(page, '.ez-free-cell b'), []);
      assert.deepEqual(await outside(page, '.ez-free-cell'), []);
      await ctx.close();
    });
  }
  for (const [path, view, w, h] of [['', 'easy', 1366, 800], ['', 'full', 1366, 800], ['easy/stop', 'easy', 360, 740], ['plan', 'full', 360, 740], ['plan', 'full', 1366, 800], ['', 'easy', 360, 740]])
    for (const lang of ['en', 'ml']) for (const large of [false, true]) {
      await check(`f362731-2. Icons keep their size, ${path || 'home'}, ${view}, ${w}, ${lang}, ${large ? 'large' : 'normal'} text`, async () => {
        const { ctx, page } = await open(path, { w, h, lang, view, large });
        const small = await page.evaluate(() => [...document.querySelectorAll('svg.lucide')].filter((el) => el.getClientRects().length)
          .map((el) => ({ el, want: Number(el.getAttribute('width')), got: el.getBoundingClientRect().width })).filter((x) => x.want && x.got < x.want - 1)
          .map((x) => `${x.el.getAttribute('class')} in "${x.el.parentElement.textContent.trim().slice(0, 25)}": ${Math.round(x.got)} of ${x.want} px`));
        assert.deepEqual(small, []);
        assert.ok((await tooWide(page)) <= 0, `page ${await tooWide(page)} px too wide`);
        if (path === 'easy/stop') {
          const tight = await page.locator('.ez-go').evaluateAll((els) => els.map((el) => {
            const b = el.getBoundingClientRect(), rg = document.createRange(); rg.selectNodeContents(el);
            const q = [...rg.getClientRects()].filter((r) => r.width > 1); return Math.min(Math.min(...q.map((r) => r.top)) - b.top, b.bottom - Math.max(...q.map((r) => r.bottom))); }).filter((room) => room < 8));
          assert.ok(await page.locator('.ez-go').count() > 0, 'no stop button on the page');
          assert.deepEqual(tight, [], 'words touch the top or bottom edge of the button');
        }
        await ctx.close();
      });
    }
} finally { await browser.close(); }
console.log(failed ? `${failed} FAILED` : 'ALL LAYOUT CHECKS OK');
process.exit(failed ? 1 : 0);
