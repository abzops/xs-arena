// Set-up steps of a new centre and the landing page (QA 8875276): never wider than the screen, and no
// words leave their button or card. Phone, tablet, laptop; normal and large (130%, 150%) text. Made-up data.
// Usage: XS_CHROME=… node tests/ui/setup-fit.mjs <playwright> [base url] [folder for pictures]
import { createRequire } from 'node:module';
import { mockApi, centre } from './mock.mjs';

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
  const run = async (name, url, signedIn, act) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, screen: { width: w, height: h }, reducedMotion: 'reduce' });
    if (signedIn) await mockApi(ctx, { lang: 'en', view: 'full' }); else await ctx.route((u) => !u.href.startsWith(base), (r) => r.abort());
    await ctx.addInitScript((t) => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = t; }), text);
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
  centre.name = saved;
  await run('step-2-nothing', `${base}s/${centre.slug}/welcome?step=2`, true, async (page) => {
    for (let k = 0; k < 60 && await page.locator('.setup-item.on').count(); k++) await page.locator('.setup-item.on button[aria-label^="Fewer"]').first().click();
    await page.getByText('Pick what you have').waitFor({ timeout: 5000 });
  });
}
await browser.close();
if (failed) { console.log(`${failed} OF ${n} SET-UP SCREENS FAILED`); process.exit(1); }
console.log(`SET-UP FITS (${n} screens)`);
