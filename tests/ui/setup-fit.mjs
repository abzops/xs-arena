// Set-up steps of a new centre and the landing page (QA 8875276): never wider than the screen, and no
// words leave their button or card. Phone, tablet, laptop; normal and large (130%, 150%) text. Made-up data.
// Usage: XS_CHROME=… node tests/ui/setup-fit.mjs <playwright> [base url] [folder for pictures]
import { createRequire } from 'node:module';
import { mockApi, centre, state } from './mock.mjs';

const [pw = 'playwright', base = 'http://localhost:4173/', out] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pw);
const browser = await chromium.launch({ executablePath: process.env.XS_CHROME });
let failed = 0, n = 0;
const look = (page) => page.evaluate(() => {
  const bad = [], de = document.documentElement;
  const wide = Math.max(de.scrollWidth, ...[...document.querySelectorAll('nav a, nav button, header a, header button, .setup .btn, .setup .card')].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect().right)) - window.screen.width;
  if (wide > 1) bad.push(`${Math.round(wide)} px too wide`);
  for (const el of document.querySelectorAll('.btn, .lp-signin, .setup-steps button')) {
    if (!el.getClientRects().length) continue;
    const r = document.createRange(); r.selectNodeContents(el);
    const words = [...r.getClientRects()].filter((q) => q.width > 1), own = el.getBoundingClientRect(), card = el.closest('.card')?.getBoundingClientRect();
    const name = el.textContent.trim().slice(0, 32);
    if (words.some((q) => q.right > own.right + 1 || q.left < own.left - 1 || q.bottom > own.bottom + 1 || q.top < own.top - 1)) bad.push(`words leave the button "${name}"`);
    if (card && (own.right > card.right + 1 || own.left < card.left - 1)) bad.push(`"${name}" leaves its card`);
  }
  return bad;
});
for (const [size, w, h] of [['phone', 360, 740], ['tablet', 820, 1180], ['laptop', 1366, 800]]) for (const text of ['100%', '130%', '150%']) {
  const run = async (name, url, signedIn, act, { lang = 'en', view = 'full' } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, screen: { width: w, height: h }, reducedMotion: 'reduce' });
    if (signedIn) await mockApi(ctx, { lang, view }); else await ctx.route((u) => !u.href.startsWith(base), (r) => r.abort());
    // Easy view has its own normal size (118.75%), so 100% there means: leave it
    if (view === 'full' || text !== '100%') await ctx.addInitScript((t) => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = t; }), text);
    const page = await ctx.newPage();
    await page.goto(url);
    await page.locator('h1, h2, .setup .btn').first().waitFor({ timeout: 15000 });
    await page.waitForTimeout(500);
    if (act) await act(page);
    const bad = await look(page); n++;
    if (out) await page.screenshot({ path: `${out}/${name}-${size}-${text.replace('%', '')}.png`, fullPage: name !== 'landing' });
    if (bad.length) { failed++; console.log(`FAIL ${size} ${text} ${name}: ${[...new Set(bad)].join('; ')}`); }
    await ctx.close();
  };
  await run('landing', base, false);
  for (let step = 1; step <= 6; step++) await run(`step-${step}`, `${base}s/${centre.slug}/welcome?step=${step}`, true);
  // the logo square keeps its shape and a long centre name stays in its box (QA 3b1e63d)
  const saved = centre.name;
  for (const name of ['G7', 'Galaxy Gaming Arena', 'Cue and Console Gaming Lounge Kozhikode', 'Thiruvananthapuram Snookerparlour']) {
    centre.name = name;
    for (const [where, path] of [['step-1', 'welcome?step=1'], ['settings', 'settings']]) await run(`${where}-logo-${name.length}`, `${base}s/${centre.slug}/${path}`, true, async (page) => {
      await page.locator('.profile-logo').waitFor({ timeout: 8000 });
      const bad = await page.evaluate(() => {
        const q = (x) => document.querySelector(x).getBoundingClientRect(), logo = q('.profile-logo'), name = q('.profile-name'), box = q('.profile-preview');
        return [Math.abs(logo.width - 72) > 0.5 || Math.abs(logo.height - 72) > 0.5 ? `logo ${Math.round(logo.width)} x ${Math.round(logo.height)}` : '',
          (() => { const t = document.querySelector('.profile-name').firstChild, r = document.createRange(); let i = 0; const cut = [];
            for (const word of t.data.split(' ')) { r.setStart(t, i); r.setEnd(t, i + word.length); if (new Set([...r.getClientRects()].map((c) => Math.round(c.top))).size > 1) cut.push(word); i += word.length + 1; } return cut.length ? `broken word: ${cut}` : ''; })(),
          name.right > box.right - 8 || name.top < box.top + 4 ? 'name leaves its box' : ''].filter(Boolean).join(', ');
      });
      if (bad) { failed++; console.log(`FAIL ${size} ${text} ${where}, "${name}": ${bad}`); }
      if (out) await page.locator('.profile-preview').screenshot({ path: `${out}/logo-${where}-${name.length}-${size}-${text.replace('%', '')}.png` });
    });
  }
  // step 5: a long staff name and username; side menu: a long centre name. Whole words, nothing cut (QA 73c6d04)
  const words = async (page, where, sel, boxSel) => {
    await page.locator(sel).first().waitFor({ timeout: 8000 });
    await page.evaluate(() => document.fonts.ready);
    const bad = await page.evaluate(([sel, boxSel]) => [...document.querySelectorAll(sel)].flatMap((el) => {
      const box = el.closest(boxSel), c = getComputedStyle(box), edge = box.getBoundingClientRect().right - parseFloat(c.paddingRight), out = [];
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = walk.nextNode(); t; t = walk.nextNode()) for (const m of t.data.matchAll(/\S+/g)) {
        const r = document.createRange(); r.setStart(t, m.index); r.setEnd(t, m.index + m[0].length);
        const q = [...r.getClientRects()].filter((x) => x.width > 1);
        if (new Set(q.map((x) => Math.round(x.top))).size > 1) out.push(`broken word: ${m[0]}`);
        const over = Math.max(...q.map((x) => x.right)) - edge;
        if (over > 0.5) out.push(`${m[0]} cut by ${Math.round(over)} px`);
      }
      return out;
    }), [sel, boxSel]);
    if (bad.length) { failed++; console.log(`FAIL ${size} ${text} ${where}: ${bad.join('; ')}`); }
  };
  centre.name = 'Thiruvananthapuram Snookerparlour';
  for (const lang of ['en', 'ml']) for (const view of ['full', 'easy']) {
    await run(`step-5-staff-${lang}-${view}`, `${base}s/${centre.slug}/welcome?step=5`, true,
      (page) => words(page, `step 5, staff, ${lang}, ${view}`, '.setup .item .title, .setup .item .meta .mono', '.main-col'), { lang, view });
    if (size === 'laptop') await run(`side-menu-${lang}-${view}`, `${base}s/${centre.slug}/settings`, true,
      (page) => words(page, `side menu, ${lang}, ${view}`, '.sidebar .gym-block strong', '.gym-block'), { lang, view });
  }
  centre.name = saved;
  // Team and step 5 with a longer username; Settings of a centre without the snacks add-on (QA 66312bf)
  state.longStaff = true; state.noSnacks = true;
  for (const lang of ['en', 'ml']) for (const view of ['full', 'easy']) {
    for (const [where, path, main] of [['team', 'team', ''], ['step-5-long', 'welcome?step=5', '.setup ']]) await run(`${where}-${lang}-${view}`, `${base}s/${centre.slug}/${path}`, true,
      (page) => words(page, `${where}, ${lang}, ${view}`, `${main}.item .meta .mono`, '.main-col'), { lang, view });
    await run(`settings-no-snacks-${lang}-${view}`, `${base}s/${centre.slug}/settings`, true, async (page) => {
      await page.locator('.addon-row .btn').waitFor({ timeout: 8000 });
      const over = await page.evaluate(() => { const b = document.querySelector('.addon-row .btn').getBoundingClientRect(), c = document.querySelector('[data-testid=plan-card]').getBoundingClientRect(); return Math.round(b.right - c.right); });
      if (over > 0) { failed++; console.log(`FAIL ${size} ${text} settings, no snacks, ${lang}, ${view}: button leaves its card by ${over} px`); }
    }, { lang, view });
  }
  state.longStaff = false; state.noSnacks = false;
  await run('step-2-nothing', `${base}s/${centre.slug}/welcome?step=2`, true, async (page) => {
    for (let k = 0; k < 60 && await page.locator('.setup-item.on').count(); k++) await page.locator('.setup-item.on button[aria-label^="Fewer"]').first().click();
    await page.getByText('Pick what you have').waitFor({ timeout: 5000 });
  });
}
await browser.close();
if (failed) { console.log(`${failed} OF ${n} SET-UP SCREENS FAILED`); process.exit(1); }
console.log(`SET-UP FITS (${n} screens)`);
