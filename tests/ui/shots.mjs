// Screenshots of every main screen on made-up data (tests/ui/mock.mjs): Full and Easy view, the Plan
// page, pay sheet, plan-end popup and top line, at 360x740, 820x1180 and 1366x800, normal and large
// text (root text 130%, like a phone's large font). For each picture it measures text that is cut
// (ellipsis or clipped) and anything wider than the screen, and lists page errors.
// Usage: XS_CHROME=… node tests/ui/shots.mjs <playwright> [base] [out dir] [lang en|ml]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mockApi, centre, state } from './mock.mjs';

const [pw = 'playwright', base = 'http://localhost:4173/', out = '/tmp/xs-shots', lang = 'en'] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pw);
mkdirSync(out, { recursive: true });
const s = `${base}s/${centre.slug}`;
const SIZES = [[360, 740], [820, 1180], [1366, 800]];
const FULL = ['', 'floor', 'bookings', 'bills', 'customers', 'customers/c1', 'snacks', 'expenses', 'day', 'shift', 'prices', 'designer', 'offers', 'rc',
  'assets', 'repairs', 'team', 'settings', 'ai', 'plan'];
const EASY = ['', 'easy/start', 'easy/stop', 'easy/free'];
const day = (ms) => new Date(Date.now() + ms).toISOString();

// What is cut or too wide on the page now. Ignores hidden things and the floor map's canvas.
const measure = () => {
  const vw = document.documentElement.clientWidth, faults = [];
  if (document.documentElement.scrollWidth > vw + 1) faults.push(`page ${document.documentElement.scrollWidth}px wide on ${vw}px`);
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (el.closest('svg, canvas, .floor-map, .map, [data-map], .cal, .table-scroll, .scroll-x')) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || +cs.opacity === 0) continue;
    const text = (el.innerText || '').trim().replace(/\s+/g, ' ');
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own && (cs.overflow !== 'visible' || cs.textOverflow === 'ellipsis') && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2))
      faults.push(`cut: "${text.slice(0, 60)}" (${el.scrollWidth}>${el.clientWidth}) <${el.tagName.toLowerCase()} class="${el.className}">`);
    const scroller = (() => { for (let a = el.parentElement; a; a = a.parentElement) { const o = getComputedStyle(a).overflowX; if (o === 'auto' || o === 'scroll') return true; } return false; })();
    if (own && !scroller && r.right > vw + 1 && cs.position !== 'fixed') faults.push(`off screen: "${text.slice(0, 60)}" right ${Math.round(r.right)} > ${vw}`);
  }
  return [...new Set(faults)];
};

const browser = await chromium.launch({ executablePath: process.env.XS_CHROME });
const report = [];
async function shot(name, size, large, view, go) {
  const phone = size[0] < 720;
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1 });
  await mockApi(ctx, { lang, view });
  if (large) await ctx.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '130%'; }));
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message.split('\n')[0]));
  try { await go(page); } catch (e) { errors.push(`step: ${e.message.split('\n')[0]}`); }
  await page.waitForTimeout(600);
  const file = `${out}/${name}-${size[0]}${large ? '-large' : ''}.png`;
  await page.screenshot({ path: file, fullPage: false });
  const faults = await page.evaluate(measure);
  report.push({ file, faults, errors });
  await ctx.close();
}
const open = (path) => async (page) => { await page.goto(`${s}/${path}`); await page.locator('main h1, main h2, main button, [role=dialog]').first().waitFor(); };

try {
  for (const size of SIZES) for (const large of [false, true]) {
    for (const p of FULL) await shot(`full-${p.replace(/\//g, '_') || 'home'}`, size, large, 'full', open(p));
    for (const p of EASY) await shot(`easy-${p.replace(/\//g, '_') || 'home'}`, size, large, 'easy', open(p));
    await shot('pay-sheet', size, large, 'full', async (page) => {
      await open('plan')(page); await page.locator('[data-testid=choose-growth]').click(); await page.locator('[data-testid=pay-sheet]').waitFor();
    });
    // plan-end: trial ended yesterday, extra days run to tomorrow night → popup and top line
    state.subscription = { ...state.subscription, trial_ends_at: day(-864e5), notice: { kind: 'trial', stage: 'pay_by', ends_at: day(-864e5),
      days_left: 1, pay_by: day(864e5), extra_days: 2, today: new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10) } };
    await shot('end-popup', size, large, 'full', async (page) => { await page.goto(s); await page.locator('[data-testid=end-body]').waitFor(); });
    await shot('top-line', size, large, 'full', async (page) => {
      await page.goto(s); await page.locator('[data-testid=end-body]').waitFor();
      await page.keyboard.press('Escape'); await page.locator('[data-testid=end-body]').waitFor({ state: 'detached' }); await page.locator('[data-testid=end-banner]').waitFor();
    });
    state.subscription = { ...state.subscription, trial_ends_at: day(10 * 864e5), notice: null };
  }
} finally { await browser.close(); }
writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 1));
const bad = report.filter((r) => r.faults.length || r.errors.length);
for (const r of bad) console.log(r.file.split('/').pop(), [...r.errors.map((e) => `ERROR ${e}`), ...r.faults].join(' | '));
console.log(`${report.length} pictures, ${bad.length} with a fault`);
