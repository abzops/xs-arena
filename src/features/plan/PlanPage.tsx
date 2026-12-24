// Settings → Plan: what the centre is on, what it uses, and paying for a plan by Razorpay.
// Prices and limits come from the database (plans, plan_features); the amount charged is
// decided on the server, never here.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Minus, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useCentre } from '../../app/centre';
import { Loading, Notice, Segmented, Sheet, useToast } from '../../components/ui';
import { checkPayment, startPayment, type Period } from '../../lib/billingApi';
import { errorMessage } from '../../lib/errors';
import { formatINR } from '../../lib/money';
import { rpc, supabase } from '../../lib/supabase';
import { PLAN_LABEL, type Plan, type PlanCode } from '../../lib/types';
import { statusWords } from './endNoticeWords';
import './plan.css';

type Usage = { resources: number; staff: number; ai_used: number };
type Feature = { plan: PlanCode; feature: string; limit_value: number | null };
type Payment = { id: string; plan: PlanCode; period: Period; amount_paise: number; status: string; paid_at: string | null; period_end: string | null; created_at: string };

const rupees = (paise: number) => formatINR(paise);
const dayWord = (ms: number) => { const d = ms / 86_400_000; const n = d >= 10 ? Math.round(d) : Math.round(d * 10) / 10; return `${n} day${n === 1 ? '' : 's'}`; };
const dateText = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

// The rows of the comparison, in brochure order.
const ROWS: { label: string; feature: string; kind: 'limit' | 'flag'; unit?: string }[] = [
  { label: 'Tables, consoles & tracks', feature: 'resources', kind: 'limit' },
  { label: 'Staff logins besides you', feature: 'staff_logins', kind: 'limit' },
  { label: 'Floor, bills, UPI & shifts', feature: 'billing', kind: 'flag' },
  { label: 'Online bookings', feature: 'online_booking', kind: 'flag' },
  { label: 'XS AI assistant', feature: 'xs_ai', kind: 'limit', unit: ' / month' },
  { label: 'Loyalty points & RC fleet', feature: 'loyalty', kind: 'flag' },
  { label: 'TV board', feature: 'tv_display', kind: 'flag' },
];

export function PlanPage() {
  const { centre, role, plan, subscription, limits } = useCentre();
  const owner = role === 'owner';
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [period, setPeriod] = useState<Period>(subscription?.period === 'year' ? 'year' : 'month');
  const [busy, setBusy] = useState<PlanCode | null>(null);
  const [paying, setPaying] = useState<PlanCode | null>(null);   // pay sheet open for this plan
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const plans = useQuery({
    queryKey: ['plans'],
    queryFn: async () => {
      const [p, f] = await Promise.all([
        supabase.from('plans').select('*').order('sort'),
        supabase.from('plan_features').select('*'),
      ]);
      if (p.error) throw p.error;
      if (f.error) throw f.error;
      return { plans: p.data as Plan[], features: f.data as Feature[] };
    },
    staleTime: 60 * 60_000,
  });
  const usage = useQuery({ queryKey: ['plan-usage', centre.id], queryFn: () => rpc<Usage>('plan_usage', { p_centre: centre.id }) });
  const payments = useQuery({
    queryKey: ['saas-payments', centre.id], enabled: owner,
    queryFn: async () => {
      const { data, error } = await supabase.from('saas_payments').select('id,plan,period,amount_paise,status,paid_at,period_end,created_at')
        .eq('centre_id', centre.id).eq('status', 'paid').order('paid_at', { ascending: false }).limit(12);
      if (error) throw error;
      return data as Payment[];
    },
  });

  // Back from Razorpay: ?billing=<payment id>. Ask the server (which asks Razorpay) a few times.
  const handled = useRef(false);
  useEffect(() => {
    const id = params.get('billing');
    if (!id || handled.current) return;
    handled.current = true;
    setChecking(true);
    (async () => {
      for (let i = 0; i < 6; i++) {
        try {
          const r = await checkPayment(centre.id, id);
          if (r.status === 'paid') {
            await qc.invalidateQueries({ queryKey: ['centre'] });
            await qc.invalidateQueries({ queryKey: ['saas-payments', centre.id] });
            toast(`Payment received. Thank you!${r.paid_until ? ` Your plan runs until ${dateText(r.paid_until)}.` : ''}`);
            break;
          }
          if (r.status === 'expired' || r.status === 'cancelled') { setErr('That payment was not completed. You can try again.'); break; }
        } catch (e) { setErr(errorMessage(e)); break; }
        if (i === 5) setErr('We have not received the payment yet. If money left your account, it will show here within a few minutes — or write to support@xelorsoft.com.');
        await new Promise((r) => setTimeout(r, 2500));
      }
      setChecking(false);
      params.delete('billing'); params.delete('razorpay_payment_id'); params.delete('razorpay_payment_link_id');
      params.delete('razorpay_payment_link_reference_id'); params.delete('razorpay_payment_link_status'); params.delete('razorpay_signature');
      setParams(params, { replace: true });
    })();
  }, [params, setParams, centre.id, qc, toast]);

  async function choose(code: PlanCode) {
    setErr(null); setBusy(code);
    try {
      const ret = `${window.location.origin}/s/${centre.slug}/plan`;
      const { url } = await startPayment(centre.id, code, period, ret);
      window.location.assign(url);
    } catch (e) { setErr(errorMessage(e)); setBusy(null); }
  }

  if (plans.isPending) return <Loading rows={5} />;
  if (plans.error) return <Notice tone="bad">{errorMessage(plans.error)}</Notice>;
  const list = plans.data.plans;
  const feat = (p: PlanCode, f: string) => plans.data.features.find((x) => x.plan === p && x.feature === f);
  const price = (p: Plan) => (period === 'year' ? p.price_year_paise : p.price_month_paise);
  const growth = list.find((p) => p.code === 'growth'), pro = list.find((p) => p.code === 'pro');
  const gap = growth && pro ? price(pro) - price(growth) : 0;

  const ok = subscription?.ok !== false;
  const trial = subscription?.status === 'trialing';
  const endIso = trial ? subscription?.trial_ends_at : subscription?.paid_until;
  const daysLeft = endIso ? Math.ceil((Date.parse(endIso) - now) / 86_400_000) : null;
  const u = usage.data;
  const lim = (f: string) => limits[f];

  return (
    <div className="stack lg plan-page">
      <div className="page-head"><h1>Plan</h1></div>

      <section className={`card plan-now ${ok ? '' : 'ended'}`} data-testid="plan-now">
        <div className="plan-now-head">
          <div>
            <span className="muted plan-k">Your plan</span>
            <b className="plan-name">XS Arena {PLAN_LABEL[plan]}{trial ? ' · free trial' : ''}</b>
            <span className={ok ? 'muted' : 'plan-bad'}>
              {!ok ? 'Ended. You can still see and export everything; choose a plan to make changes again.'
                : subscription?.notice ? statusWords(subscription.notice)
                : trial ? `${daysLeft === 0 ? 'Ends today' : daysLeft === 1 ? 'Ends tomorrow' : `${daysLeft ?? 0} days left`} · ends ${dateText(endIso!)}`
                : endIso ? `Paid until ${dateText(endIso)}${subscription?.period === 'year' ? ' · yearly' : subscription?.period === 'month' ? ' · monthly' : ''}`
                : 'Active'}
            </span>
          </div>
          {trial && ok && <span className="badge ok">Trial</span>}
        </div>
        {u && (
          <div className="plan-usage">
            <Meter label="Tables, consoles & tracks" used={u.resources} limit={lim('resources')} />
            <Meter label="Staff logins" used={u.staff} limit={lim('staff_logins')} />
            {lim('xs_ai') !== undefined && <Meter label="XS AI this month" used={u.ai_used} limit={lim('xs_ai')} />}
          </div>
        )}
      </section>

      {checking && <Notice tone="info">Checking your payment with Razorpay…</Notice>}
      {err && <Notice tone="bad">{err}</Notice>}

      <div className="plan-head">
        <h2>{trial || !ok ? 'Choose your plan' : 'Change or renew'}</h2>
        <Segmented label="Billing period" value={period} onChange={setPeriod}
          options={[{ value: 'month', label: 'Monthly' }, { value: 'year', label: 'Yearly · 2 months free' }]} />
      </div>

      <div className="plan-tiers">
        {list.map((p) => {
          const current = !trial && ok && p.code === plan;
          return (
            <article key={p.code} className={`plan-tier ${p.code}`} data-testid={`plan-${p.code}`}>
              {p.code === 'pro' && <span className="plan-badge">Recommended</span>}
              <span className="tn">{p.name}</span>
              <b className="tp">{rupees(price(p))}</b>
              <span className="tper">per {period === 'year' ? 'year' : 'month'}</span>
              <span className="tl">{p.tagline}</span>
              {owner ? (
                <button className={`btn ${p.code === 'pro' ? 'primary' : ''}`} disabled={!!busy || checking}
                  onClick={() => { setErr(null); setPaying(p.code); }} data-testid={`choose-${p.code}`}>
                  {busy === p.code ? 'Opening Razorpay…' : current ? 'Renew' : `Choose ${p.name}`}
                </button>
              ) : <span className="muted tsm">{current ? 'Current plan' : ''}</span>}
            </article>
          );
        })}
      </div>
      {gap > 0 && <p className="plan-gap">Pro is only <b>{rupees(gap)}</b> more than Growth — no limits, unlimited XS AI and the TV board.</p>}
      {!owner && <Notice tone="info">Only the owner can pay for XS Arena.</Notice>}

      <section className="card flush">
        <table className="plan-cmp">
          <thead><tr><th />{list.map((p) => <td key={p.code} className={p.code === 'pro' ? 'pro' : ''}>{p.name}</td>)}</tr></thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r.feature}>
                <th>{r.label}</th>
                {list.map((p) => {
                  const f = feat(p.code, r.feature);
                  const cell = !f ? <Minus size={16} className="no" aria-label="Not included" />
                    : r.kind === 'flag' || f.limit_value === null
                      ? (r.kind === 'limit' ? 'Unlimited' : <Check size={18} className="yes" aria-label="Included" />)
                      : r.feature === 'xs_ai' && p.code === 'pro' ? 'Unlimited*' : `${r.feature === 'resources' ? 'Up to ' : ''}${f.limit_value}${r.unit ?? ''}`;
                  return <td key={p.code} className={p.code === 'pro' ? 'pro' : ''}>{cell}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted tsm plan-foot">*Fair use, about 3,000 AI commands a month. Prices per centre. A new period starts when the current one ends — trial days you have left are kept.</p>
      </section>

      <p className="muted tsm plan-secure"><ShieldCheck size={16} /> Pay by UPI, card or net banking on Razorpay. XS Arena never sees your card or bank details.</p>

      {paying && (
        <PaySheet centreId={centre.id} plan={list.find((x) => x.code === paying)!} period={period} trial={trial}
          busy={busy === paying} onPay={() => void choose(paying)} onClose={() => setPaying(null)} />
      )}

      {owner && !!payments.data?.length && (
        <section className="card stack">
          <h2>Payments</h2>
          <ul className="list flush">
            {payments.data.map((p) => (
              <li key={p.id} className="item row" style={{ justifyContent: 'space-between' }}>
                <span>{PLAN_LABEL[p.plan]} · {p.period === 'year' ? '1 year' : '1 month'}<br /><span className="muted tsm">Paid {p.paid_at ? dateText(p.paid_at) : ''}{p.period_end ? ` · until ${dateText(p.period_end)}` : ''}</span></span>
                <b>{rupees(p.amount_paise)}</b>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

type Quote = { kind: 'new' | 'renewal' | 'upgrade'; start: string; end: string; list: number; credit: number; cash: number; bonus_seconds: number };
const whenText = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

/** Before paying: the real start, end and amount (the same quote the payment uses), then the Pay button. */
function PaySheet({ centreId, plan, period, trial, busy, onPay, onClose }: {
  centreId: string; plan: Plan; period: Period; trial: boolean; busy: boolean; onPay: () => void; onClose: () => void;
}) {
  const quote = useQuery({
    queryKey: ['saas-quote', centreId, plan.code, period],
    queryFn: () => rpc<Quote>('quote_saas_payment', { p_centre: centreId, p_plan: plan.code, p_period: period }),
    staleTime: 0, gcTime: 0,
  });
  const q = quote.data;
  const [now] = useState(() => Date.now());
  return (
    <Sheet title={`${plan.name} · ${period === 'year' ? '1 year' : '1 month'}`} onClose={onClose}>
      {quote.isPending && <Loading rows={3} />}
      {quote.error && <Notice tone="bad">{errorMessage(quote.error)}</Notice>}
      {q && (
        <div className="stack pay-sheet" data-testid="pay-sheet">
          <dl className="pay-dates">
            <div><dt>Starts</dt><dd data-testid="pay-start">{whenText(q.start)}</dd></div>
            <div><dt>Ends</dt><dd data-testid="pay-end">{whenText(q.end)}</dd></div>
            <div><dt>You pay</dt><dd className="num" data-testid="pay-amount">{rupees(q.cash)}</dd></div>
          </dl>
          <ul className="pay-why muted">
            {Date.parse(q.start) > now + 60_000 && <li>{trial ? 'Your free trial' : 'Your current plan'} stays until it starts.</li>}
            {Date.parse(q.start) < now - 60_000 && <li>It starts {dayWord(now - Date.parse(q.start))} back: the extra days after your plan ended are counted.</li>}
            {q.credit > 0 && q.cash < q.list && <li>{rupees(q.credit)} not yet used on your current plan comes off the price of {rupees(q.list)}.</li>}
            {q.bonus_seconds > 0 && <li>Your unused {rupees(q.credit)} adds {dayWord(q.bonus_seconds * 1000)} to {plan.name}.</li>}
            <li>Nothing renews by itself. No GST is added.</li>
          </ul>
          <button className="btn primary block" disabled={busy} onClick={onPay} data-testid="pay-go">
            {busy ? 'Opening Razorpay…' : `Pay ${rupees(q.cash)} on Razorpay`}</button>
        </div>
      )}
    </Sheet>
  );
}

function Meter({ label, used, limit }: { label: string; used: number; limit: number | undefined }) {
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div className="meter">
      <div className="meter-top"><span>{label}</span><b>{used}{limit !== undefined ? ` of ${limit}` : ''}</b></div>
      {limit !== undefined && <div className="meter-bar" role="progressbar" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used} aria-label={label}><i style={{ width: `${pct}%` }} className={pct >= 100 ? 'full' : pct >= 80 ? 'near' : ''} /></div>}
      {limit === undefined && <span className="muted tsm">Unlimited</span>}
    </div>
  );
}
