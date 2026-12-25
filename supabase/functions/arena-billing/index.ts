// Supabase Edge Function: /functions/v1/arena-billing  (XS Arena plan payments; same design as XS Gym's xs-billing)
//   POST { action: 'start', centre_id, plan, period, return_url } → { payment_id, url }
//        Makes a Razorpay payment link for the centre owner. The app sends the owner to `url`;
//        Razorpay sends them back to return_url (?billing=<payment_id>&razorpay_...).
//   POST { action: 'check', centre_id, payment_id }      → { status, paid_until? }
//        Asks Razorpay whether the link is paid and, if so, applies it (idempotent).
//   POST { action: 'status' }                              → { configured, mode, webhook }
//
// With test keys only centres marked billing_test (Xelorsoft's demo/test centres) can pay:
// start refuses everyone else and apply_saas_payment refuses test payments for them.
//
// The owner's permission is checked in the database as the signed-in user
// (prepare_saas_payment, and RLS on saas_payments). The service key only records the
// link and applies a payment after Razorpay itself says the link is paid; the browser's
// word is never trusted. Secrets: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET.

const ALLOWED_ORIGINS = ['https://arena.xelorsoft.com', 'http://localhost:5173', 'http://localhost:4173'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RZP = Deno.env.get('RAZORPAY_API_BASE') ?? 'https://api.razorpay.com/v1';   // overridable only for local contract tests

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

const env = (k: string) => { try { return Deno.env.get(k)?.trim() || undefined; } catch { return undefined; } };

function errorFrom(body: unknown, fallback: string): string {
  const b = body as { message?: string; msg?: string; error?: unknown; hint?: string } | null;
  const e = b?.error as { description?: string } | string | undefined;
  return b?.message ?? b?.msg ?? (typeof e === 'string' ? e : e?.description) ?? fallback;
}

async function rest(path: string, init: RequestInit & { token?: string } = {}) {
  const service = !init.token;
  const key = service ? env('SUPABASE_SERVICE_ROLE_KEY') : env('SUPABASE_ANON_KEY');
  if (!key) throw new ApiError('XS503: payments are not set up on the server yet.', 503);
  const res = await fetch(`${env('SUPABASE_URL')}${path}`, {
    ...init,
    headers: {
      apikey: key, authorization: `Bearer ${init.token ?? key}`, 'content-type': 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = errorFrom(body, `db ${res.status}`);
    if (/^XS\d{3}:/.test(msg)) {
      const code = Number(msg.slice(2, 5));
      throw new ApiError(msg, code === 401 ? 403 : [403, 404, 429].includes(code) ? code : 400);
    }
    if (/permission denied|JWT/i.test(msg)) throw new ApiError('XS403: only the owner can pay for XS Arena', 403);
    console.error('arena-billing db', path.split('?')[0], res.status, msg.slice(0, 200));
    throw new ApiError('XS500: could not save. Please try again.', 500);
  }
  return body;
}

function razorpayAuth() {
  const id = env('RAZORPAY_KEY_ID'), secret = env('RAZORPAY_KEY_SECRET');
  if (!id || !secret) throw new ApiError('XS503: online payment is not set up yet. Please contact Xelorsoft.', 503);
  return { id, header: `Basic ${btoa(`${id}:${secret}`)}`, mode: id.startsWith('rzp_live_') ? 'live' : 'test' };
}

async function razorpay(method: string, path: string, body?: unknown) {
  const auth = razorpayAuth();
  const res = await fetch(`${RZP}${path}`, {
    method,
    headers: { authorization: auth.header, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('arena-billing razorpay', method, path.split('/').slice(0, 2).join('/'), res.status, errorFrom(out, '').slice(0, 200));
    if (res.status === 401) throw new ApiError('XS503: online payment is not set up correctly. Please contact Xelorsoft.', 503);
    throw new ApiError('XS502: Razorpay did not respond. Please try again.', 502);
  }
  return out as Record<string, unknown>;
}

function safeReturnUrl(raw: unknown): URL {
  let u: URL;
  try { u = new URL(String(raw ?? '')); } catch { throw new ApiError('XS422: return address is missing', 400); }
  if (!ALLOWED_ORIGINS.includes(u.origin)) throw new ApiError('XS422: return address is not allowed', 400);
  return u;
}

type Prepared = {
  centre_id: string; centre_name: string; centre_phone: string | null; slug: string; user_id: string; email: string | null;
  plan: string; plan_name: string; period: 'month' | 'year'; months: number; amount_paise: number; billing_test: boolean;
  quote: { start: string; end: string; kind: string; credit: number; cash: number; value?: number; valid_until: string | null; starts_at_payment?: boolean };
};

/** Largest upgrade-credit change between the pay sheet and the link (the credit shrinks every second). */
const MAX_CREDIT_DRIFT_PAISE = 100;
/** The India calendar day of a time, e.g. 2027-01-31. */
const istDay = (iso: unknown) => new Date(Date.parse(String(iso)) + 5.5 * 3600_000).toISOString().slice(0, 10);
const CHANGED = 'XS409: the dates or amount changed since this page opened. Please check them again.';

/**
 * What the owner saw on the pay sheet must be what the link charges and the payment applies.
 * A fixed start (after the trial or the current plan, or within the extra days) must match to the
 * second, and the end too. A start "when you pay" must still be one, on the same India day for start
 * and end. The amount must match, except an upgrade starting when you pay: its credit shrinks every
 * second, so up to Rs 1 is allowed and the owner is charged exactly what he saw (the stored quote
 * keeps cash + credit, so it matches the money charged). Exported for the contract test.
 */
export function holdShown(p: Pick<Prepared, 'amount_paise' | 'quote'>, b: Record<string, unknown>) {
  const shown = b.expect_start !== undefined || b.expect_end !== undefined || b.expect_amount !== undefined || b.expect_starts_at_payment !== undefined;
  if (!shown) return;   // the old app (before this release) shows no dates
  const q = p.quote, atPay = q.starts_at_payment === true, expectAtPay = b.expect_starts_at_payment === true;
  const sameTime = (a: unknown, c: unknown) => a != null && Date.parse(String(a)) === Date.parse(String(c));
  const datesOk = atPay
    ? expectAtPay && istDay(b.expect_start) === istDay(q.start) && istDay(b.expect_end) === istDay(q.end)
    : !expectAtPay && sameTime(b.expect_start, q.start) && sameTime(b.expect_end, q.end);
  const expect = Number(b.expect_amount);
  const drift = expect - p.amount_paise;
  const amountOk = Number.isInteger(expect) && (drift === 0 || (q.kind === 'upgrade' && atPay && Math.abs(drift) <= MAX_CREDIT_DRIFT_PAISE));
  if (!datesOk || !amountOk) throw new ApiError(CHANGED, 409);
  if (drift !== 0) {   // charge what the page showed; the stored quote says the same
    p.amount_paise = expect;
    q.cash = expect;
    q.credit = q.credit - drift;
  }
}

// Test keys must never be used to "pay" for a real centre (only Xelorsoft test centres).
const NOT_OPEN = 'XS503: online payment is not open yet. Please contact Xelorsoft at support@xelorsoft.com.';

async function start(b: Record<string, unknown>, token: string) {
  const centre = String(b.centre_id ?? '');
  if (!UUID.test(centre)) throw new ApiError('XS422: centre is missing', 400);
  const ret = safeReturnUrl(b.return_url);
  const mode = razorpayAuth().mode;

  // 1. Permission, plan fit and price — as the owner, in the database.
  const p = await rest('/rest/v1/rpc/prepare_saas_payment', {
    method: 'POST', token, body: JSON.stringify({ p_centre: centre, p_plan: String(b.plan ?? ''), p_period: String(b.period ?? '') }),
  }) as Prepared;
  if (mode !== 'live' && !p.billing_test) throw new ApiError(NOT_OPEN, 503);
  holdShown(p, b);

  // 2. Record the attempt.
  const [row] = await rest('/rest/v1/saas_payments', {
    method: 'POST', headers: { prefer: 'return=representation' },
    body: JSON.stringify({ centre_id: centre, plan: p.plan, period: p.period, months: p.months, amount_paise: p.amount_paise, created_by: p.user_id, mode, quote: p.quote }),
  }) as Array<{ id: string }>;

  // 3. Make the payment link. It returns to the app with ?billing=<row id>.
  ret.searchParams.set('billing', row.id);
  const contact = (p.centre_phone ?? '').replace(/[^\d+]/g, '');
  const link = await razorpay('POST', '/payment_links', {
    amount: p.amount_paise, currency: 'INR', accept_partial: false,
    reference_id: row.id,
    description: `XS Arena ${p.plan_name} (${p.period === 'year' ? '1 year' : '1 month'}) for ${p.centre_name}`.slice(0, 2048),
    customer: {
      name: p.centre_name.slice(0, 80),
      ...(p.email && !p.email.endsWith('@staff.xelorsoft.com') ? { email: p.email } : {}),
      ...(/^\+?\d{10,13}$/.test(contact) ? { contact } : {}),
    },
    notify: { sms: false, email: false }, reminder_enable: false,
    // an hour, or until the dates on the pay sheet stop holding (end of the last extra day), at least 16 min (Razorpay's minimum)
    expire_by: linkExpiry(p.quote?.valid_until ?? null),
    notes: { product: 'xs-arena', centre_id: centre, saas_payment_id: row.id, plan: p.plan, period: p.period },
    callback_url: ret.toString(), callback_method: 'get',
  });
  const linkId = String(link.id ?? ''), url = String(link.short_url ?? '');
  if (!linkId || !url) throw new ApiError('XS502: Razorpay did not return a payment link. Please try again.', 502);
  await rest(`/rest/v1/saas_payments?id=eq.${row.id}`, {
    method: 'PATCH', body: JSON.stringify({ link_id: linkId, link_url: url }),
  });
  console.log('arena-billing start', centre, p.plan, p.period, mode);
  return { payment_id: row.id, url };
}

async function check(b: Record<string, unknown>, token: string) {
  const id = String(b.payment_id ?? '');
  if (!UUID.test(id) || !UUID.test(String(b.centre_id ?? ''))) throw new ApiError('XS422: payment is missing', 400);
  // RLS: only the centre's owner can see the row.
  const rows = await rest(`/rest/v1/saas_payments?id=eq.${id}&centre_id=eq.${b.centre_id}&select=id,status,link_id,amount_paise,period_end`, { token }) as
    Array<{ id: string; status: string; link_id: string | null; amount_paise: number; period_end: string | null }>;
  const row = rows[0];
  if (!row) throw new ApiError('XS404: payment not found', 404);
  if (row.status === 'paid') return { status: 'paid', paid_until: row.period_end };
  if (!row.link_id) return { status: row.status };

  const link = await razorpay('GET', `/payment_links/${encodeURIComponent(row.link_id)}`);
  const status = String(link.status ?? '');
  if (status === 'paid') {
    const pays = (link.payments as Array<{ payment_id: string; status: string; amount: number; created_at?: number }> | null) ?? [];
    const pay = pays.find((x) => x.status === 'captured') ?? pays[0];
    const r = await rest('/rest/v1/rpc/apply_saas_payment', {
      method: 'POST', body: JSON.stringify({ p_link_id: row.link_id, p_payment_id: pay?.payment_id ?? null, p_amount_paise: Number(link.amount_paid),
        p_paid_at: pay?.created_at ? new Date(pay.created_at * 1000).toISOString() : null }),
    }) as { paid_until: string };
    console.log('arena-billing paid (check)', b.centre_id);
    return { status: 'paid', paid_until: r.paid_until };
  }
  if (status === 'expired' || status === 'cancelled') {
    await rest(`/rest/v1/saas_payments?id=eq.${id}&status=eq.created`, { method: 'PATCH', body: JSON.stringify({ status }) });
    return { status };
  }
  return { status: 'created' };
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin') ?? '';
  const cors = {
    'access-control-allow-origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
    'access-control-allow-methods': 'POST, OPTIONS',
    vary: 'origin',
  };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
    status, headers: { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  try {
    const token = /^Bearer\s+(\S+)$/i.exec((req.headers.get('authorization') ?? '').trim())?.[1] ?? '';
    if (!token) throw new ApiError('XS401: sign in required', 401);
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { throw new ApiError('XS400: request body must be JSON', 400); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError('XS400: request body must be a JSON object', 400);
    if (body.action === 'start') return json(200, await start(body, token));
    if (body.action === 'check') return json(200, await check(body, token));
    if (body.action === 'status') return json(200, { configured: !!(env('RAZORPAY_KEY_ID') && env('RAZORPAY_KEY_SECRET')), mode: env('RAZORPAY_KEY_ID')?.startsWith('rzp_live_') ? 'live' : 'test', webhook: !!env('RAZORPAY_WEBHOOK_SECRET') });
    throw new ApiError('XS400: unknown action', 400);
  } catch (e) {
    const status = e instanceof ApiError ? e.status : 500;
    if (!(e instanceof ApiError)) console.error('arena-billing', e instanceof Error ? e.message : e);
    return json(status, { error: e instanceof ApiError ? e.message : 'XS500: something went wrong. Please try again.' });
  }
});

export function linkExpiry(validUntil: string | null, now = Date.now()): number {
  const hour = now + 60 * 60 * 1000;
  const until = validUntil ? Date.parse(validUntil) : NaN;
  const t = Number.isFinite(until) ? Math.min(hour, until) : hour;
  return Math.floor(Math.max(t, now + 16 * 60 * 1000) / 1000);
}
