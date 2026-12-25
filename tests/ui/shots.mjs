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
  // text that runs out of its box (a card, tile, button or cell): past the box's inner edge (its padding)
  const boxOf = (el) => {
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const c = getComputedStyle(a);
      const painted = (c.backgroundColor !== 'rgba(0, 0, 0, 0)' && c.backgroundColor !== 'transparent') || parseFloat(c.borderLeftWidth) > 0 || parseFloat(c.borderRightWidth) > 0;
      if (painted && a.getBoundingClientRect().width < vw - 4) return a;
      if (c.overflowX !== 'visible') return null;   // inside a scroller: the scroller decides
    }
    return null;
  };
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('svg, canvas, .floor-map, .map, [data-map], [aria-hidden=true]')) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || +cs.opacity === 0 || cs.textOverflow === 'ellipsis') continue;
    const box = boxOf(el); if (!box) continue;
    const b = box.getBoundingClientRect(), bc = getComputedStyle(box);
    const inL = b.left + parseFloat(bc.borderLeftWidth) + parseFloat(bc.paddingLeft) * 0.5 - 1;
    const inR = b.right - parseFloat(bc.borderRightWidth) - parseFloat(bc.paddingRight) * 0.5 + 1;
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      const rg = document.createRange(); rg.selectNodeContents(n);
      for (const r of rg.getClientRects()) {
        if (r.width < 2) continue;
        if (r.right > inR || r.left < inL) { faults.push(`out of its box: "${n.textContent.trim().slice(0, 40)}" (${Math.round(Math.max(r.right - inR, inL - r.left))} px) <${box.tagName.toLowerCase()} class="${box.className}">`); break; }
      }
    }
  }
  // text lying over other text (not inside it): each text box against the others
  const boxes = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('svg, canvas, .floor-map, .map, [data-map], .cal, [aria-hidden=true]')) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || +cs.opacity === 0 || cs.position === 'fixed' && el.closest('.toasts, [role=status]')) continue;
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      const rg = document.createRange(); rg.selectNodeContents(n);
      // only the part that can be seen: text scrolled out of a scroller (a row of day chips) is not drawn
      let clip = { left: -1e9, right: 1e9, top: -1e9, bottom: 1e9 };
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const o = getComputedStyle(a); if (o.overflowX === 'visible' && o.overflowY === 'visible') continue;
        const q = a.getBoundingClientRect(); clip = { left: Math.max(clip.left, q.left), right: Math.min(clip.right, q.right), top: Math.max(clip.top, q.top), bottom: Math.min(clip.bottom, q.bottom) };
      }
      for (const r0 of rg.getClientRects()) {
        const r = { left: Math.max(r0.left, clip.left), right: Math.min(r0.right, clip.right), top: Math.max(r0.top, clip.top), bottom: Math.min(r0.bottom, clip.bottom) };
        r.width = r.right - r.left; r.height = r.bottom - r.top;
        if (r.width > 2 && r.height > 2) boxes.push({ el, r, t: n.textContent.trim().slice(0, 30) });
      }
    }
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
    const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (w > 3 && h > Math.min(a.r.height, b.r.height) * 0.3) {
      // two layers (a popup or the floating XS AI button over a page that scrolls under it) are not a
      // fault, except a button over a button: that one can't be tapped
      const layer = (el) => { for (let x = el; x; x = x.parentElement) { const p = getComputedStyle(x).position; if (p === 'fixed' || p === 'sticky' || x.matches('[role=dialog]')) return x; } return null; };
      const la = layer(a.el), lb = layer(b.el);
      if (la !== lb) {
        const ba = a.el.closest('button, a'), bb = b.el.closest('button, a');
        if (!(la && lb && ba && bb && !a.el.closest('[role=dialog]') && !b.el.closest('[role=dialog]'))) continue;   // two things that both stay put
        faults.push(`button over button: "${a.t}" / "${b.t}"`); continue;
      }
      faults.push(`overlap: "${a.t}" / "${b.t}"`);
    }
  }
  return [...new Set(faults)];
};

const browser = await chromium.launch({ executablePath: process.env.XS_CHROME });
const report = [];
async function shot(name, size, large, view, go) {
  const phone = size[0] < 720;
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1 });
  await mockApi(ctx, { lang, view });
  if (large) await ctx.addInitScript((size) => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = size; }), process.env.XS_LARGE || '130%');
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message.split('\n')[0]));
  try { await go(page); } catch (e) { errors.push(`step: ${e.message.split('\n')[0]}`); }
  await page.waitForTimeout(600);
  const file = `${out}/${name}-${size[0]}${large ? '-large' : ''}.png`;
  await page.screenshot({ path: file, fullPage: true });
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
