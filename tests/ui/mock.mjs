// Made-up XS Arena data and a signed-in session for the UI tests (the same form as XS Gym's
// tests/ui/mock.mjs). Every Supabase call is answered here: no request leaves the machine, and no
// real or demo centre is used. state.* lets a test change the plan or the notice.
export const REF = process.env.XS_TEST_SUPABASE_REF || 'ppdfdymgtvrimmhcrmbl';
const userId = '11111111-1111-4111-8111-111111111111';
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
export const centre = {
  id: '22222222-2222-4222-8222-222222222222', name: 'Cue & Console Kochi', slug: 'cue-console', phone: '+919800000000', email: null,
  address: 'MG Road', city: 'Kochi', timezone: 'Asia/Kolkata', currency: 'INR', upi_id: 'cueconsole@upi', gstin: null, gst_enabled: false, gst_rate_bp: 1800,
  prices_include_tax: true, open_time: '10:00', close_time: '23:00', slot_minutes: 30, booking_enabled: true, booking_note: null, booking_advance_bp: 0,
  booking_advance_on: false, booking_hold_minutes: 15, booking_days_ahead: 7, booking_durations: [30, 60, 90, 120], booking_lead_minutes: 30,
  invoice_prefix: 'CC', invoice_seq: 12, customer_seq: 40, status: 'active', onboarded_at: '2026-11-20T05:00:00Z', created_at: '2026-11-20T05:00:00Z',
  require_customer: true, logo_path: null, cover_path: null, about: null, maps_url: null, instagram: null, upi_mode: 'amount', upi_qr_path: null, upi_payee: null,
};
const me = { id: 's1', centre_id: centre.id, user_id: userId, role: 'owner', display_name: 'Anil', title: null, phone: null, email: 'owner@example.com',
  username: null, guide_seen_at: '2026-11-20T05:10:00Z', avatar_path: null, color: '#7C5CFF', sort: 0, status: 'active' };
const PERMS = ['floor.operate', 'floor.design', 'pricing.manage', 'billing.create', 'billing.discount', 'billing.void', 'customers.manage', 'inventory.manage',
  'expenses.manage', 'loyalty.manage', 'reports.view', 'staff.manage', 'settings.manage'];
const FEATURES = ['floor', 'billing', 'expenses', 'waitlist', 'reports_basic', 'online_booking', 'resources', 'staff_logins', 'xs_ai', 'loyalty', 'rc_fleet', 'reports_full', 'auto_whatsapp', 'tv_display', 'snacks'];

export const state = {
  // trial with 10 days left, no notice; a test can set notice (popup + line at the top) or ok=false
  subscription: { centre_id: centre.id, plan: 'pro', status: 'trialing', trial_ends_at: iso(now + 10 * 864e5), paid_until: null, ok: true, period: null, notice: null },
};

const rc = (id, price, extra = {}) => ({ id: `rc-${id}`, activity_id: id, version: 1, billing_mode: 'per_minute', price_paise: price, block_minutes: 60, slot_minutes: 15,
  min_minutes: 30, grace_minutes: 5, overtime_price_paise: null, per_player: false, included_players: 1, extra_player_paise: 0, time_rules: [], addons: [], active: true, ...extra });
const activities = [
  { id: 'a-snooker', name: 'Snooker', kind: 'table', icon: 'snooker', color: '#16A34A', active: true, rate_card: rc('a-snooker', 20000) },
  { id: 'a-pool', name: 'Pool', kind: 'table', icon: 'pool', color: '#2563EB', active: true, rate_card: rc('a-pool', 15000) },
  { id: 'a-ps5', name: 'PS5', kind: 'console', icon: 'ps5', color: '#7C3AED', active: true, rate_card: rc('a-ps5', 12000) },
  { id: 'a-rc', name: 'RC Drift', kind: 'track', icon: 'rc', color: '#EA580C', active: true, rate_card: rc('a-rc', 15000, { billing_mode: 'per_slot', per_player: true }) },
];
const floorId = 'f1';
let x = 40;
const res = (id, name, a, w, h, extra = {}) => { const r = { id, floor_id: floorId, activity_id: a, name, shape: 'rect', x, y: 60, w, h, rotation: 0, points: null,
  capacity: 4, online_bookable: true, status: 'active', session: null, cloth: null, games: [], open_tickets: 0, ...extra }; x += w + 40; return r; };
const running = (min, cost, name) => ({ id: `sess-${name}`, status: 'running', started_at: iso(now - min * 60e3), players: 2, planned_minutes: 60, frames: 0, tab_id: `tab-${name}`,
  billable_seconds: min * 60, running_since: iso(now), cost_paise: cost, customer: { name } });
export const resources = [
  res('r1', 'Snooker 1', 'a-snooker', 370, 190, { session: running(25, 10000, 'Rahul') }), res('r2', 'Snooker 2', 'a-snooker', 370, 190),
  res('r3', 'Pool 1', 'a-pool', 260, 140), res('r4', 'Pool 2', 'a-pool', 260, 140, { session: running(70, 17500, 'Anjali') }),
  res('r5', 'PS5 A', 'a-ps5', 160, 110), res('r6', 'PS5 B', 'a-ps5', 160, 110, { status: 'out_of_service', open_tickets: 1 }),
  res('r7', 'Drift track', 'a-rc', 700, 450),
  res('r8', 'Championship Table', 'a-snooker', 370, 190, { session: running(50, 16700, 'Vivek') }), res('r9', 'Championship Table 2', 'a-snooker', 370, 190),
];
const floor = { id: floorId, name: 'Main floor', width: 4200, height: 700, outline: [[0, 0], [4200, 0], [4200, 700], [0, 700]], fixtures: [], version: 3 };
const day = new Date(now + 5.5 * 3600e3).toISOString().slice(0, 10);
const bookings = [{ id: 'b1', activity_id: 'a-snooker', activity: 'Snooker', color: '#16A34A', name: 'Vishnu', phone: '+919800000011', party_size: 2,
  starts_at: `${day}T19:00:00+05:30`, ends_at: `${day}T20:00:00+05:30`, minutes: 60, status: 'confirmed', source: 'online', estimate_paise: 20000, advance_paise: 0,
  paid_paise: 0, payment_status: 'pay_at_counter', code: 'K7Q2', resource_id: null, resource: null, session_id: null, session_status: null, game: null,
  note: null, created_at: iso(now - 864e5), arrived_at: null, seated_at: null }];
export const floorState = () => ({ server_time: iso(Date.now()), floors: [floor], activities, resources, waitlist: [], bookings,
  open_tabs: [{ id: 'tab-Rahul', label: 'Snooker 1', opened_at: iso(now - 25 * 60e3), customer: 'Rahul', live: true }] });

const plans = [
  { code: 'starter', name: 'Starter', sort: 1, price_month_paise: 79900, price_year_paise: 799000, tagline: 'Up to 2 tables' },
  { code: 'growth', name: 'Growth', sort: 2, price_month_paise: 199900, price_year_paise: 1999000, tagline: 'Up to 6 tables' },
  { code: 'pro', name: 'Pro', sort: 3, price_month_paise: 249900, price_year_paise: 2499000, tagline: 'Unlimited' }];
const pf = (plan, feature, limit = null) => ({ plan, feature, limit_value: limit });
const planFeatures = ['starter', 'growth', 'pro'].flatMap((p) => ['floor', 'billing', 'expenses', 'waitlist', 'reports_basic', 'online_booking'].map((f) => pf(p, f)))
  .concat([pf('starter', 'resources', 2), pf('growth', 'resources', 6), pf('pro', 'resources'), pf('starter', 'staff_logins', 1), pf('growth', 'staff_logins', 3), pf('pro', 'staff_logins'),
    pf('growth', 'xs_ai', 300), pf('pro', 'xs_ai', 3000), pf('growth', 'loyalty'), pf('pro', 'loyalty'), pf('pro', 'tv_display')]);

const summary = () => ({ today: day, revenue_today: 425000, collected_today: 400000, bills_today: 9, methods_today: { cash: 250000, upi: 150000 },
  revenue_month: 8450000, expenses_month: 1320000, expenses_by_category: { Rent: 1000000, Electricity: 320000 }, new_customers_month: 18, customers_total: 212,
  team_total: 3, low_stock: 1, by_activity_today: { Snooker: 200000, Pool: 125000, PS5: 100000 }, snacks_today: 30000, busy_now: 2, resources_total: 7,
  waiting_now: 0, open_tabs: 1, dues_paise: 45000, last7: Array.from({ length: 7 }, (_, i) => ({ d: new Date(now - (6 - i) * 864e5).toISOString().slice(0, 10), v: 300000 + i * 20000 })),
  birthdays_week: [] });
const expenses = [{ id: 'e2', centre_id: centre.id, category: 'Rent', amount_paise: 4283650, method: 'bank', paid_from: 'bank', note: 'December rent and maintenance', spent_on: day,
  created_at: iso(now - 7200e3), created_by: userId, void_at: null, void_reason: null, photo_path: null, recurring_id: null, created_by_name: 'Anil', status: 'ok' },
  { id: 'e1', centre_id: centre.id, category: 'Electricity', amount_paise: 320000, method: 'upi', paid_from: 'bank', note: 'KSEB bill', spent_on: day,
  created_at: iso(now - 3600e3), created_by: userId, void_at: null, void_reason: null, photo_path: null, recurring_id: null, created_by_name: 'Anil', status: 'ok' }];
const bills = [{ id: 'bill1', centre_id: centre.id, bill_no: 'CC-0012', status: 'paid', total_paise: 37000, paid_paise: 37000, subtotal_paise: 37000, discount_paise: 0,
  created_at: iso(now - 2 * 3600e3), customer_id: null, customers: { full_name: 'Rahul', phone: '+919800000012' }, tab_id: 'tab-old', void_at: null,
  lines: { games: [{ resource: 'Snooker 2', activity: 'Snooker', minutes: 90, amount_paise: 30000 }], items: [{ name: 'Soft drink', qty: 2, amount_paise: 8000 }] } }];
const customers = [{ id: 'c2', centre_id: centre.id, customer_no: 2, full_name: 'Sreelakshmi Gopalakrishnan Nair', phone: '+919800000013', email: null, visit_count: 2, last_visit_at: iso(now - 3 * 864e5),
  total_spent_paise: 90000, points: 20, tags: [], notes: null, created_at: '2026-11-25T05:00:00Z', status: 'active' },
  { id: 'c1', centre_id: centre.id, customer_no: 1, full_name: 'Rahul Krishnan', phone: '+919800000012', email: null, visit_count: 7, last_visit_at: iso(now - 864e5),
  total_spent_paise: 260000, points: 120, tags: [], notes: null, created_at: '2026-11-21T05:00:00Z', status: 'active' }];

export function body(url, method = 'GET', post = null) {
  const u = new URL(url);
  const p = u.pathname;
  if (p.startsWith('/auth/v1/user')) return session.user;
  if (p.startsWith('/auth/v1/')) return {};
  // the arena-billing function: a test sets state.billing to answer it (see tests/ui/payment.mjs)
  if (p === '/functions/v1/arena-billing' && state.billing) return state.billing(JSON.parse(post || '{}'));
  if (p.startsWith('/functions/v1/')) return { error: 'not in this test' };
  const rpc = p.split('/rpc/')[1];
  if (rpc === 'centre_context') return { centre, me, subscription: state.subscription, plan: state.subscription.plan, permissions: PERMS,
    features: state.subscription.ok === false ? [] : state.noSnacks ? FEATURES.filter((f) => f !== 'snacks') : FEATURES, limits: {}, addons: ['snacks'] };
  if (rpc === 'my_centres') return [{ id: centre.id, name: centre.name, slug: centre.slug, role: 'owner', logo_path: null }];
  if (rpc === 'my_home') return [{ centre_id: centre.id, name: centre.name, slug: centre.slug, role: 'owner', city: centre.city }];
  if (rpc === 'floor_state') return floorState();
  if (rpc === 'dashboard_summary') return summary();
  if (rpc === 'plan_usage') return { resources: 6, staff: 1, ai_used: 12 };
  if (rpc === 'quote_saas_payment' && state.quote) return state.quote(JSON.parse(post || '{}'));
  if (rpc === 'quote_saas_payment') {
    const a = JSON.parse(post || '{}'), pl = plans.find((x) => x.code === a.p_plan) ?? plans[2], year = a.p_period === 'year';
    const price = year ? pl.price_year_paise : pl.price_month_paise, start = state.subscription.trial_ends_at;
    return { kind: 'new', start, end: iso(Date.parse(start) + (year ? 365 : 31) * 864e5), list: price, credit: 0, cash: price, bonus_seconds: 0, months: year ? 12 : 1 };
  }
  if (rpc === 'bookings_for_day') return bookings;
  if (rpc === 'booking_day_grid') return { open: `${day}T10:00:00+05:30`, close: `${day}T23:00:00+05:30`, step_minutes: 30, server_time: iso(Date.now()),
    activities: activities.map((a, i) => ({ id: a.id, name: a.name, color: a.color, capacity: 2, load: Array.from({ length: 26 }, (_, k) => (k === 10 + i ? 1 : 0)) })) };
  if (rpc === 'current_shift') return null;
  if (rpc === 'day_summary') return { date: day, centre: centre.name, revenue_paise: 425000, expenses_paise: 320000, net_paise: 105000, discount_paise: 0, bills: 9, customers: 8,
    games: 11, snacks_paise: 30000, unpaid_paise: 45000, bookings: 1, by_game: [{ name: 'Snooker', amount_paise: 200000, games: 5 }, { name: 'Pool', amount_paise: 125000, games: 4 }],
    by_method: { cash: 250000, upi: 150000 }, alerts: [] };
  if (rpc === 'loyalty_settings_get') return { enabled: false };
  if (rpc === 'push_public_key') return null;
  if (rpc) return null;
  const table = p.split('/rest/v1/')[1];
  if (table === 'plans') return plans;
  if (table === 'plan_features') return planFeatures;
  if (table === 'saas_payments') return u.searchParams.get('status') === 'eq.created' && state.unfinished ? state.unfinished(u) : [];
  if (table === 'expenses') return expenses;
  if (table === 'recurring_expenses') return [];
  if (table === 'bills') return bills;
  if (table === 'customers') return customers;
  if (table === 'activities') return activities;
  if (table === 'resources') return resources;
  if (table === 'products') return [{ id: 'p1', centre_id: centre.id, name: 'Soft drink', price_paise: 4000, stock_qty: 3, reorder_level: 5, kind: 'retail', active: true }];
  if (table === 'centre_staff') return [me, { ...me, id: 's2', user_id: '33333333-3333-4333-8333-333333333333', role: 'front_desk', display_name: 'Muhammed Faizal Kunjumuhammed', username: 'faizal.kunjumuhammed', email: null },
    ...(state.longStaff ? [{ ...me, id: 's3', user_id: '44444444-4444-4444-8444-444444444444', role: 'front_desk', display_name: 'Gopalakrishnan Thiruvananth', username: 'gopalakrishnan.thiruvananth', email: null }] : [])];
  if (table === 'centres') return [centre];
  return [];
}

const fakeJwt = (payload) => ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify(payload)).toString('base64url'), 'sig'].join('.');
const exp = Math.floor(Date.now() / 1000) + 10 * 365 * 86400;
export const session = { access_token: fakeJwt({ sub: userId, exp, role: 'authenticated' }), refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: exp,
  user: { id: userId, email: 'owner@example.com', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-11-01T00:00:00Z' } };

/** Signs the context in, and answers every Supabase call from the made-up data above. Nothing reaches the internet. */
export async function mockApi(ctx, { lang = 'en', view = 'full' } = {}) {
  await ctx.addInitScript(([key, value, l, v]) => {
    localStorage.setItem(key, value); localStorage.setItem('xs-lang', l); localStorage.setItem('xs-view', v);
  }, [`sb-${REF}-auth-token`, JSON.stringify(session), lang, view]);
  // live updates go over a web socket, which ctx.route does not catch: keep them on this machine too
  await ctx.routeWebSocket(new RegExp(`^wss://${REF}\\.supabase\\.co/`), () => {});
  await ctx.route(`https://${REF}.supabase.co/**`, (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (req.url().includes('/realtime/')) return route.abort();
    let data = body(req.url(), req.method(), req.postData());
    // a row asked for by id (…?id=eq.c1): only that row
    const idq = new URL(req.url()).searchParams.get('id');
    if (Array.isArray(data) && idq?.startsWith('eq.')) data = data.filter((r) => String(r.id) === idq.slice(3));
    if (data && data.__status) return route.fulfill({ status: data.__status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ error: data.error ?? 'down' }) });
    if ((req.headers()['accept'] ?? '').includes('vnd.pgrst.object') && Array.isArray(data)) data = data[0] ?? null;
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(data) });
  });
  // fonts and pictures from elsewhere: not needed and not allowed out
  await ctx.route(/^https:\/\/(?!localhost)(?!127\.0\.0\.1)(?!.*supabase\.co).*/, (route) => route.abort());
}
