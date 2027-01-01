// The guest pages, on made-up data: booking page /b/<slug> through to "Confirm booking", and the
// ticket /t/<token>. Phone, tablet and laptop; text at 100, 130 and 150%; a centre name with a long
// word. Checks: nothing wider than the screen, no text out of its button or time box, the buttons
// can be pressed.
// Usage: XS_CHROME=… node tests/ui/guest-fit.mjs <playwright> [base url] [pictures folder]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { mockApi } from './mock.mjs';

const [pw = 'playwright', base = 'http://localhost:4173/', out = '/tmp/guest-fit'] = process.argv.slice(2);
const { chromium } = createRequire(import.meta.url)(pw);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.XS_CHROME });
const SIZES = [[360, 740], [820, 1180], [1366, 800]];
const TEXT = [100, 130, 150];
const NAMES = ['Cue and Console Gaming Lounge', 'Thiruvananthapuramcuesportsandconsoles Arena'];

const day = (d) => new Date(Date.now() + 5.5 * 3600e3 + d * 864e5).toISOString().slice(0, 10);
const centre = (name) => ({ name, slug: 'guest-test', address: 'MG Road', city: 'Kochi', phone: '+919800000000', timezone: 'Asia/Kolkata',
  open_time: '10:00', close_time: '23:00', slot_minutes: 30, note: null, advance_bp: 0, hold_minutes: 15, days_ahead: 7,
  durations: [30, 60, 90, 120], lead_minutes: 30, advance_on: false, logo_path: null, cover_path: null, about: null, maps_url: null, instagram: null });
const activity = { id: 'a1', name: 'Snooker', kind: 'table', color: '#16A34A', icon: 'snooker', online_tables: 2, tables: 2, max_players: 4, free_now: 1,
  price: { mode: 'per_minute', price_paise: 20000, slot_minutes: 30, per_player: false } };
const slots = Array.from({ length: 24 }, (_, i) => {
  const h = 10 + Math.floor(i / 2), m = i % 2 ? '30' : '00';
  return { at: `${day(1)}T${String(h).padStart(2, '0')}:${m}:00+05:30`, local: `${String(h).padStart(2, '0')}:${m}`, free: i % 5 !== 3 };
});
const ticket = (name) => ({ can_cancel: true,
  centre: { name, slug: 'guest-test', address: 'MG Road', city: 'Kochi', phone: '+919800000000', timezone: 'Asia/Kolkata', hold_minutes: 15 },
  booking: { id: 'b1', activity_id: 'a1', activity: 'Snooker', color: '#16A34A', name: 'Vishnu Narayanan', phone: '+919800000011', party_size: 2,
    starts_at: `${day(1)}T19:00:00+05:30`, ends_at: `${day(1)}T20:00:00+05:30`, minutes: 60, status: 'confirmed', source: 'online',
    estimate_paise: 20000, advance_paise: 0, paid_paise: 0, payment_status: 'pay_at_counter', code: 'K7Q2', resource_id: null, resource: null,
    session_id: null, session_status: null, note: null, created_at: new Date().toISOString(), arrived_at: null, seated_at: null, game: null } });

async function page(size, text, name) {
  const phone = size[0] < 720;
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, isMobile: phone, hasTouch: phone });
  await mockApi(ctx);
  const answer = (data) => (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(data) });
  await ctx.route(/\/rpc\/booking_page/, answer({ server_time: new Date().toISOString(), centre: centre(name), activities: [activity], floors: [], resources: [] }));
  await ctx.route(/\/rpc\/booking_slots/, answer({ slots, estimate_paise: 20000 }));
  await ctx.route(/\/rpc\/booking_ticket/, answer(ticket(name)));
  if (text !== 100) await ctx.addInitScript((t) => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${t}%`; }), text);
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  return { ctx, p, errors };
}

// Nothing wider than the screen; text inside each button and time box (1 px allowed); each named button pressable.
async function fits(p, buttons) {
  const faults = await p.evaluate(() => {
    const bad = [], vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > vw + 1) bad.push(`page ${document.documentElement.scrollWidth} px wide on ${vw}`);
    for (const box of document.querySelectorAll('.book-page .btn, .book-page .slot, .book-page .chip, .book-page .game-card, [role=dialog] .btn')) {
      const b = box.getBoundingClientRect(); if (!b.width) continue;
      const c = getComputedStyle(box);
      const l = b.left + parseFloat(c.borderLeftWidth) - 1, r = b.right - parseFloat(c.borderRightWidth) + 1;
      const t = b.top + parseFloat(c.borderTopWidth) - 1, btm = b.bottom - parseFloat(c.borderBottomWidth) + 1;
      const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (!n.textContent.trim()) continue;
        const rg = document.createRange(); rg.selectNodeContents(n);
        for (const q of rg.getClientRects()) if (q.width > 1 && (q.right > r || q.left < l || q.bottom > btm || q.top < t)) { bad.push(`"${n.textContent.trim().slice(0, 30)}" out of its box`); break; }
      }
      // the row of days scrolls sideways by design: a day further along is not off the screen
      const inScroller = (() => { for (let a = box.parentElement; a; a = a.parentElement) { const o = getComputedStyle(a).overflowX; if (o === 'auto' || o === 'scroll') return true; } return false; })();
      if (!inScroller && b.right > vw + 1) bad.push(`"${box.textContent.trim().slice(0, 30)}" off the screen`);
    }
    for (const h of document.querySelectorAll('.book-page h1, .book-page h2')) if (h.getBoundingClientRect().right > vw + 1) bad.push(`title "${h.textContent.slice(0, 30)}" off the screen`);
    return bad;
  });
  for (const name of buttons) {
    const btn = p.getByRole('button', { name, exact: true }).or(p.getByRole('link', { name, exact: true })).first();
    await btn.scrollIntoViewIfNeeded();
    const free = await btn.evaluate((el) => { const r = el.getBoundingClientRect(); const x = el.ownerDocument.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!x && el.contains(x); });
    if (!free) faults.push(`"${name}" can't be pressed`);
  }
  return faults;
}

let failed = 0, shots = 0;
for (const size of SIZES) for (const text of TEXT) for (const name of NAMES) {
  const label = `${size[0]}x${size[1]} ${text}% "${name.slice(0, 20)}…"`;
  const { ctx, p, errors } = await page(size, text, name);
  try {
    await p.goto(`${base}b/guest-test`);
    await p.getByRole('heading', { level: 1 }).waitFor();
    await p.getByRole('button', { name: /Snooker/ }).click();
    await p.locator('.slot:not(.skeleton)').first().waitFor();
    await p.locator('.slot:not([disabled])').first().click();
    let faults = await fits(p, ['Book']);
    await p.screenshot({ path: `${out}/book-${size[0]}-${text}-${NAMES.indexOf(name)}.png`, fullPage: true }); shots++;
    await p.getByRole('button', { name: 'Book', exact: true }).click();
    await p.getByRole('dialog').waitFor();
    faults = faults.concat((await fits(p, ['Confirm booking'])).map((f) => `confirm: ${f}`));
    await p.screenshot({ path: `${out}/confirm-${size[0]}-${text}-${NAMES.indexOf(name)}.png` }); shots++;
    await p.goto(`${base}t/ticket-token-test`);
    await p.getByRole('heading', { level: 1 }).waitFor();
    faults = faults.concat((await fits(p, [`Call ${name}`])).map((f) => `ticket: ${f}`));
    await p.screenshot({ path: `${out}/ticket-${size[0]}-${text}-${NAMES.indexOf(name)}.png`, fullPage: true }); shots++;
    assert.deepEqual(faults.concat(errors), []);
    console.log('ok   ', label);
  } catch (e) { failed++; console.log('FAIL ', label, '—', (e.actual ? JSON.stringify(e.actual) : e.message.split('\n')[0]).slice(0, 400)); }
  await ctx.close();
}
await browser.close();
console.log(failed ? `${failed} FAILED (${shots} pictures in ${out})` : `GUEST PAGES FIT (${SIZES.length * TEXT.length * NAMES.length} settings, ${shots} pictures in ${out})`);
process.exit(failed ? 1 : 0);
