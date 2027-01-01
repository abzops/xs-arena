// Contract test for arena-billing + arena-billing-webhook, with a fake Razorpay and a fake
// Supabase REST API. Run: deno run -A supabase/functions/_tests/billing.contract.ts
// Checks: link amount/notes/return URL, owner token passed to the DB, test-key guard,
// origin check, "check" applies a paid link, webhook signature + product filter.
const ROOT = new URL('../', import.meta.url).pathname;
const fails: string[] = [];
const ok = (name: string, cond: unknown, seen?: unknown) => {
  console.log(`${cond ? 'pass' : 'FAIL'}  ${name}${seen === undefined ? '' : ` | ${JSON.stringify(seen).slice(0, 160)}`}`);
  if (!cond) fails.push(name);
};

// ---- fake Razorpay (8811) and fake Supabase (8812) ----
type Call = { path: string; method: string; body: any; auth: string | null };
const rzp: Call[] = [], db: Call[] = [];
let linkStatus = 'created';
const VALID = new Date(Date.now() + 30 * 60 * 1000).toISOString();
let prepared: Record<string, unknown> = {
  quote: { start: '2027-01-01T00:00:00Z', end: '2027-02-01T00:00:00Z', kind: 'new', credit: 0, cash: 2499000, valid_until: VALID },
  centre_id: '11111111-1111-1111-1111-111111111111', centre_name: 'Cue Corner', centre_phone: '9847000000', slug: 'cue-corner',
  user_id: '22222222-2222-2222-2222-222222222222', email: 'owner@example.com',
  plan: 'pro', plan_name: 'Pro', period: 'year', months: 12, amount_paise: 2499000, billing_test: false,
};
const PAYROW = '33333333-3333-3333-3333-333333333333';
const s1 = Deno.serve({ port: 8811, onListen() {} }, async (req) => {
  const u = new URL(req.url); const body = req.method === 'GET' ? null : await req.json().catch(() => null);
  rzp.push({ path: u.pathname, method: req.method, body, auth: req.headers.get('authorization') });
  if (req.method === 'POST' && u.pathname === '/v1/payment_links') return Response.json({ id: 'plink_1', short_url: 'https://rzp.io/i/abc' });
  if (req.method === 'GET' && u.pathname === '/v1/payment_links/plink_1')
    return Response.json({ id: 'plink_1', status: linkStatus, amount_paid: linkStatus === 'paid' ? 2499000 : 0, payments: linkStatus === 'paid' ? [{ payment_id: 'pay_9', status: 'captured', amount: 2499000, created_at: 1798000000 }] : [] });
  return Response.json({ error: { description: 'not found' } }, { status: 404 });
});
const s2 = Deno.serve({ port: 8812, onListen() {} }, async (req) => {
  const u = new URL(req.url); const body = req.method === 'GET' ? null : await req.json().catch(() => null);
  db.push({ path: u.pathname + u.search, method: req.method, body, auth: req.headers.get('authorization') });
  if (u.pathname === '/rest/v1/rpc/prepare_saas_payment') return Response.json(prepared);
  if (u.pathname === '/rest/v1/saas_payments' && req.method === 'POST') return Response.json([{ id: PAYROW }]);
  if (u.pathname === '/rest/v1/saas_payments' && req.method === 'PATCH') return Response.json([]);
  if (u.pathname === '/rest/v1/saas_payments' && req.method === 'GET') return Response.json([{ id: PAYROW, status: 'created', link_id: 'plink_1', amount_paise: 2499000, period_end: null }]);
  if (u.pathname === '/rest/v1/rpc/apply_saas_payment') return Response.json({ applied: true, paid_until: '2027-12-31T18:29:59Z' });
  return Response.json({ message: 'nope' }, { status: 404 });
});

async function run(fn: string, env: Record<string, string>, test: () => Promise<void>) {
  const p = new Deno.Command(Deno.execPath(), {
    args: ['run', '--allow-net', '--allow-env', `${ROOT}${fn}/index.ts`],
    env: { SUPABASE_URL: 'http://localhost:8812', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service', RAZORPAY_API_BASE: 'http://localhost:8811/v1', ...env },
    stdout: 'null', stderr: 'piped',
  }).spawn();
  for (let i = 0; i < 50; i++) { try { await fetch('http://localhost:8000', { method: 'OPTIONS' }).then((r) => r.body?.cancel()); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  try { await test(); } finally { p.kill(); await p.status; await p.stderr.cancel(); }
}
const call = (body: unknown, origin = 'https://arena.xelorsoft.com', token = 'owner-jwt') => fetch('http://localhost:8000', {
  method: 'POST', headers: { 'content-type': 'application/json', origin, authorization: `Bearer ${token}` }, body: JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json() }));

const LIVE = { RAZORPAY_KEY_ID: 'rzp_live_X', RAZORPAY_KEY_SECRET: 'secret' };
const START = { action: 'start', centre_id: '11111111-1111-1111-1111-111111111111', plan: 'pro', period: 'year', return_url: 'https://arena.xelorsoft.com/s/cue-corner/plan' };

await run('arena-billing', LIVE, async () => {
  const r = await call(START);
  ok('start returns the Razorpay link', r.status === 200 && r.body.url === 'https://rzp.io/i/abc' && r.body.payment_id === PAYROW, r.body);
  const prep = db.find((c) => c.path.includes('prepare_saas_payment'))!;
  ok('prepare runs as the owner (their token)', prep.auth === 'Bearer owner-jwt', prep.auth);
  ok('prepare gets plan + period', prep.body.p_plan === 'pro' && prep.body.p_period === 'year', prep.body);
  const ins = db.find((c) => c.path === '/rest/v1/saas_payments' && c.method === 'POST')!;
  ok('payment row recorded with the service key, live mode', ins.auth === 'Bearer service' && ins.body.mode === 'live' && ins.body.amount_paise === 2499000 && ins.body.plan === 'pro', ins.body);
  const link = rzp.find((c) => c.path === '/v1/payment_links')!;
  ok('link amount from the database, not the browser', link.body.amount === 2499000, link.body.amount);
  ok('link tagged as XS Arena', link.body.notes.product === 'xs-arena' && link.body.notes.centre_id === START.centre_id, link.body.notes);
  ok('link returns to the plan page with ?billing=', link.body.callback_url === `https://arena.xelorsoft.com/s/cue-corner/plan?billing=${PAYROW}`, link.body.callback_url);
  ok('description names plan and centre', link.body.description === 'XS Arena Pro (1 year) for Cue Corner', link.body.description);
  ok('Razorpay basic auth from secrets', link.auth === `Basic ${btoa('rzp_live_X:secret')}`);
  ok('the pay sheet quote is stored with the payment', (ins.body.quote as { start?: string })?.start === '2027-01-01T00:00:00Z', ins.body.quote);
  ok('link closes when the quoted dates stop holding (≤ valid_until, ≥ 16 min)',
    link.body.expire_by <= Math.floor(Date.parse(VALID) / 1000) && link.body.expire_by >= Math.floor(Date.now() / 1000) + 15 * 60, link.body.expire_by);
  const bad = await call({ ...START, return_url: 'https://evil.example/x' });
  ok('foreign return address refused', bad.status === 400, bad.body);
  const noTok = await call(START, undefined, '');
  ok('no sign-in refused', noTok.status === 401, noTok.body);
  ok('amount in the browser request is ignored', !('amount' in START));

  linkStatus = 'created';
  const c1 = await call({ action: 'check', centre_id: START.centre_id, payment_id: PAYROW });
  ok('check: not paid yet', c1.body.status === 'created', c1.body);
  linkStatus = 'paid';
  const c2 = await call({ action: 'check', centre_id: START.centre_id, payment_id: PAYROW });
  const ap = db.filter((c) => c.path.includes('apply_saas_payment')).pop()!;
  ok('check: paid link applied', c2.body.status === 'paid' && c2.body.paid_until === '2027-12-31T18:29:59Z', c2.body);
  ok('apply uses Razorpay amount + payment id, service key', ap.body.p_amount_paise === 2499000 && ap.body.p_payment_id === 'pay_9' && ap.auth === 'Bearer service', ap.body);
  ok('check: the time the customer paid is passed on', ap.body.p_paid_at === new Date(1798000000 * 1000).toISOString(), ap.body.p_paid_at);
  const st = await call({ action: 'status' });
  ok('status: configured live', st.body.configured === true && st.body.mode === 'live', st.body);
});

await run('arena-billing', { RAZORPAY_KEY_ID: 'rzp_test_X', RAZORPAY_KEY_SECRET: 'secret' }, async () => {
  const before = rzp.length;
  const r = await call(START);
  ok('test keys: real centre refused, no link made', r.status === 503 && rzp.length === before, r.body);
  prepared = { ...prepared, billing_test: true };
  const r2 = await call(START);
  ok('test keys: Xelorsoft test centre allowed', r2.status === 200, r2.body);
});

// ---- what the pay sheet showed must be what is charged (fault 1, QA b2aa2a7) ----
await run('arena-billing', LIVE, async () => {
  const base = { ...prepared, billing_test: false };
  const fixed = { start: '2027-01-01T00:00:00Z', end: '2027-02-01T00:00:00Z', kind: 'new', credit: 0, cash: 199900, value: 199900, valid_until: VALID, starts_at_payment: false };
  const shown = (q: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    ({ ...START, plan: 'growth', period: 'month', expect_start: q.start, expect_end: q.end, expect_amount: q.cash, expect_starts_at_payment: q.starts_at_payment, ...extra });
  const attempt = async (fresh: Record<string, unknown>, body: Record<string, unknown>) => {
    prepared = { ...base, plan: 'growth', period: 'month', months: 1, amount_paise: fresh.cash, quote: { ...fresh } };
    const links = rzp.filter((c) => c.path === '/v1/payment_links').length, rows = db.filter((c) => c.path === '/rest/v1/saas_payments' && c.method === 'POST').length;
    const r = await call(body);
    const made = rzp.filter((c) => c.path === '/v1/payment_links').length > links;
    const rowMade = db.filter((c) => c.path === '/rest/v1/saas_payments' && c.method === 'POST').length > rows;
    return { ...r, made, rowMade, link: rzp.filter((c) => c.path === '/v1/payment_links').pop()!, row: db.filter((c) => c.path === '/rest/v1/saas_payments' && c.method === 'POST').pop()! };
  };
  let r = await attempt(fixed, shown(fixed));
  ok('shown = fresh: link made for the amount shown', r.status === 200 && r.made && r.link.body.amount === 199900, r.body);
  // QA's case: sheet opened 2 Jan 23:55 (start 31 Dec, within the extra days), Pay at 00:05 → start now "when you pay"
  const later = { ...fixed, start: '2027-01-01T18:35:00Z', end: '2027-02-01T18:35:00Z', valid_until: '2027-01-03T18:30:00Z', starts_at_payment: true };
  r = await attempt(later, shown({ ...fixed, start: '2026-12-31T18:29:59Z', end: '2027-01-31T18:29:59Z' }));
  ok('dates changed since the sheet opened: stopped, no row, no link', r.status === 409 && /dates or amount changed/.test(r.body.error) && !r.made && !r.rowMade, r.body);
  r = await attempt(fixed, shown({ ...fixed, start: '2027-01-01T00:00:01Z' }));
  ok('fixed start differs by 1 second: stopped', r.status === 409 && !r.made, r.body);
  r = await attempt(fixed, shown({ ...fixed, end: '2027-02-01T00:00:01Z' }));
  ok('end differs: stopped', r.status === 409 && !r.made, r.body);
  r = await attempt(fixed, shown({ ...fixed, cash: 199800 }));
  ok('amount differs (not an upgrade): stopped', r.status === 409 && !r.made, r.body);
  const atPay = { ...fixed, start: '2027-01-05T10:00:00Z', end: '2027-02-05T10:00:00Z', starts_at_payment: true };
  r = await attempt(atPay, shown({ ...atPay, start: '2027-01-05T09:50:00Z', end: '2027-02-05T09:50:00Z' }));
  ok('start when you pay, same India day: allowed', r.status === 200 && r.made, r.body);
  r = await attempt(atPay, shown({ ...atPay, start: '2027-01-04T18:00:00Z', end: '2027-02-04T18:00:00Z' }));
  ok('start when you pay, but the India day changed (midnight): stopped', r.status === 409 && !r.made, r.body);
  r = await attempt(atPay, shown(fixed));
  ok('fixed start shown, now "when you pay": stopped', r.status === 409 && !r.made, r.body);
  // upgrade starting now: the credit shrank by 36 paise while the sheet was open (₹2,241.26 shown, ₹2,241.62 fresh)
  const up = { start: '2027-01-05T10:00:00Z', end: '2027-02-05T10:00:00Z', kind: 'upgrade', credit: 25738, cash: 224162, value: 249900, valid_until: '2027-01-05T18:30:00Z', starts_at_payment: true };
  r = await attempt(up, shown({ ...up, cash: 224126 }));
  ok('upgrade: within Rs 1, charged exactly the amount shown', r.status === 200 && r.link.body.amount === 224126 && r.row.body.amount_paise === 224126, { link: r.link.body.amount, row: r.row.body.amount_paise });
  const sq = r.row.body.quote as { cash: number; credit: number };
  ok('upgrade: the stored quote matches the money charged (cash = amount, cash + credit unchanged)', sq.cash === 224126 && sq.cash + sq.credit === 249900, sq);
  r = await attempt(up, shown({ ...up, cash: 224061 }));
  ok('upgrade: more than Rs 1 apart: stopped', r.status === 409 && !r.made, r.body);
  r = await attempt({ ...up, starts_at_payment: false, start: '2027-01-31T18:29:59Z', end: '2027-02-28T18:29:59Z' },
    shown({ ...up, starts_at_payment: false, start: '2027-01-31T18:29:59Z', end: '2027-02-28T18:29:59Z', cash: 224161 }));
  ok('upgrade waiting for the trial end (fixed credit): any difference stops', r.status === 409 && !r.made, r.body);
  r = await attempt(fixed, { ...START, plan: 'growth', period: 'month' });
  ok('the old app (no dates shown) still works', r.status === 200 && r.made, r.body);
  prepared = base;
});

await run('arena-billing', {}, async () => {
  const r = await call(START);
  ok('no keys yet: clear message', r.status === 503 && /not set up/.test(r.body.error), r.body);
});

// ---- webhook ----
const SECRET = 'whsec';
async function sign(body: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))), (b) => b.toString(16).padStart(2, '0')).join('');
}
const hook = async (evt: unknown, sig?: string) => {
  const raw = JSON.stringify(evt);
  const r = await fetch('http://localhost:8000', { method: 'POST', headers: { 'x-razorpay-signature': sig ?? await sign(raw) }, body: raw });
  return { status: r.status, body: await r.json() };
};
const paid = (product: string) => ({ event: 'payment_link.paid', payload: {
  payment_link: { entity: { id: 'plink_1', amount_paid: 2499000, notes: { product, centre_id: START.centre_id } } },
  payment: { entity: { id: 'pay_9', amount: 2499000, created_at: 1798000000 } } } });
await run('arena-billing-webhook', { RAZORPAY_WEBHOOK_SECRET: SECRET }, async () => {
  const n = db.length;
  const r1 = await hook(paid('xs-arena'), 'deadbeef');
  ok('webhook: bad signature refused', r1.status === 401 && db.length === n, r1.body);
  const r2 = await hook(paid('xs-gym'));
  ok('webhook: XS Gym payment ignored', r2.status === 200 && r2.body.ignored === 'other product' && db.length === n, r2.body);
  const r3 = await hook({ event: 'payment.captured', payload: {} });
  ok('webhook: other events ignored', r3.status === 200 && db.length === n, r3.body);
  const r4 = await hook(paid('xs-arena'));
  const ap = db.filter((c) => c.path.includes('apply_saas_payment')).pop()!;
  ok('webhook: XS Arena payment applied', r4.status === 200 && r4.body.ok === true && ap.body.p_link_id === 'plink_1' && ap.body.p_amount_paise === 2499000, r4.body);
  ok('webhook: the time the customer paid is passed on', ap.body.p_paid_at === new Date(1798000000 * 1000).toISOString(), ap.body.p_paid_at);
});

await s1.shutdown(); await s2.shutdown();
console.log(fails.length ? `\n${fails.length} FAILED` : '\nAll billing contract checks passed');
Deno.exit(fails.length ? 1 : 0);
