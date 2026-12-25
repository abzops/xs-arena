// Settings → Plan: what the centre is on, what it uses, and paying for a plan by Razorpay.
// Prices and limits come from the database (plans, plan_features); the amount charged is
// decided on the server, never here.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Minus, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useCentre } from '../../app/centre';
import { Loading, Notice, Segmented, Sheet, useToast } from '../../components/ui';
import { checkPayment, startPayment, type Period } from '../../lib/billingApi';
import { errorMessage } from '../../lib/errors';
import { formatINR } from '../../lib/money';
import { rpc, supabase } from '../../lib/supabase';
import { PLAN_LABEL, type Plan, type PlanCode } from '../../lib/types';
import { dateTimeEn, dateTimeMl } from '../../components/end-notice/endDates';
import { useLang, type Lang } from '../../lib/lang';
import { statusWords } from './endNoticeWords';
import './plan.css';

type Usage = { resources: number; staff: number; ai_used: number };
type Feature = { plan: PlanCode; feature: string; limit_value: number | null };
type Payment = { id: string; plan: PlanCode; period: Period; amount_paise: number; status: string; paid_at: string | null; period_end: string | null; created_at: string };

const rupees = (paise: number) => formatINR(paise);
const RAZORPAY_FIELDS = ['razorpay_payment_id', 'razorpay_payment_link_id', 'razorpay_payment_link_reference_id', 'razorpay_payment_link_status', 'razorpay_signature'];
// Every word on this page and the pay sheet follows the app's one language (xs-standard 3b).
const ML_MONTHS = ['ജനുവരി', 'ഫെബ്രുവരി', 'മാർച്ച്', 'ഏപ്രിൽ', 'മേയ്', 'ജൂൺ', 'ജൂലൈ', 'ഓഗസ്റ്റ്', 'സെപ്റ്റംബർ', 'ഒക്ടോബർ', 'നവംബർ', 'ഡിസംബർ'];
const istParts = (iso: string) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'numeric', year: 'numeric' })
  .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
const dateIn = (iso: string, lang: Lang) => {
  if (lang === 'en') return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const { day, month, year } = istParts(iso); return `${ML_MONTHS[Number(month) - 1]} ${Number(day)}, ${year}`;
};
const dayWord = (ms: number, lang: Lang) => { const d = ms / 86_400_000; const n = d >= 10 ? Math.round(d) : Math.round(d * 10) / 10;
  return lang === 'ml' ? `${n} ദിവസം` : `${n} day${n === 1 ? '' : 's'}`; };
const TAGLINE_ML: Record<string, string> = { 'Up to 2 tables': '2 ടേബിൾ വരെ', 'Up to 6 tables': '6 ടേബിൾ വരെ', Unlimited: 'പരിധിയില്ല' };
const tr = (lang: Lang) => (en: string, ml: string) => (lang === 'ml' ? ml : en);

// The rows of the comparison, in brochure order.
const ROWS: { label: string; ml: string; feature: string; kind: 'limit' | 'flag'; unit?: [string, string] }[] = [
  { label: 'Tables, consoles & tracks', ml: 'ടേബിൾ, കൺസോൾ, ട്രാക്ക്', feature: 'resources', kind: 'limit' },
  { label: 'Staff logins besides you', ml: 'നിങ്ങളെ കൂടാതെ സ്റ്റാഫ് ലോഗിൻ', feature: 'staff_logins', kind: 'limit' },
  { label: 'Floor, bills, UPI & shifts', ml: 'ഫ്ലോർ, ബിൽ, UPI, ഷിഫ്റ്റ്', feature: 'billing', kind: 'flag' },
  { label: 'Online bookings', ml: 'ഓൺലൈൻ ബുക്കിങ്', feature: 'online_booking', kind: 'flag' },
  { label: 'XS AI assistant', ml: 'XS AI അസിസ്റ്റന്റ്', feature: 'xs_ai', kind: 'limit', unit: [' / month', ' / മാസം'] },
  { label: 'Loyalty points & RC fleet', ml: 'ലോയൽറ്റി പോയിന്റ്, RC കാറുകൾ', feature: 'loyalty', kind: 'flag' },
  { label: 'TV board', ml: 'TV ബോർഡ്', feature: 'tv_display', kind: 'flag' },
];

export function PlanPage() {
  const { centre, role, plan, subscription, limits } = useCentre();
  const owner = role === 'owner';
  const [lang] = useLang();
  const t = tr(lang);
  const dateText = (iso: string) => dateIn(iso, lang);
  const qc = useQueryClient();
  const toast = useToast();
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

  // Back from Razorpay: ?billing=<payment id>. Razorpay's own fields leave the address at once, but
  // ?billing= stays until the answer is final (paid, expired or cancelled): the webhook is not set up
  // yet, so a reload, a closed phone or a UPI payment confirmed later must still be checked again.
  // When final it leaves with replace, so the "payment received" message shows once only.
  const [params, setParams] = useSearchParams();
  const checkId = params.get('billing');
  useEffect(() => {
    if (!RAZORPAY_FIELDS.some((k) => params.has(k))) return;
    setParams((p) => { for (const k of RAZORPAY_FIELDS) p.delete(k); return p; }, { replace: true });
  }, [params, setParams]);
  const paidNow = async (paidUntil?: string) => {
    await qc.invalidateQueries({ queryKey: ['centre'] });
    await qc.invalidateQueries({ queryKey: ['saas-payments', centre.id] });
    toast(t(`Payment received. Thank you!${paidUntil ? ` Your plan runs until ${dateText(paidUntil)}.` : ''}`,
      `പണം കിട്ടി. നന്ദി!${paidUntil ? ` ${dateText(paidUntil)} വരെ പ്ലാൻ ഉണ്ട്.` : ''}`));
  };
  useEffect(() => {
    if (!checkId) return;
    let live = true;
    const done = () => setParams((p) => { p.delete('billing'); return p; }, { replace: true });
    setChecking(true);
    (async () => {
      for (let i = 0; i < 6 && live; i++) {
        try {
          const r = await checkPayment(centre.id, checkId);
          if (!live) return;
          if (r.status === 'paid') { done(); await paidNow(r.paid_until); break; }
          if (r.status === 'expired' || r.status === 'cancelled') { done(); setErr(t('That payment was not completed. You can try again.', 'ആ പേയ്മെന്റ് പൂർത്തിയായില്ല. വീണ്ടും ശ്രമിക്കാം.')); break; }
        } catch (e) { if (live) setErr(errorMessage(e)); break; }
        // not final yet: ?billing= stays, so opening or reloading the page asks Razorpay again
        if (i === 5) setErr(t('We have not received the payment yet. If money left your account, it will show here within a few minutes — or write to support@xelorsoft.com.',
          'പണം ഇതുവരെ കിട്ടിയിട്ടില്ല. അക്കൗണ്ടിൽ നിന്ന് പണം പോയിട്ടുണ്ടെങ്കിൽ കുറച്ചു മിനിറ്റിനുള്ളിൽ ഇവിടെ കാണാം — അല്ലെങ്കിൽ support@xelorsoft.com-ൽ എഴുതൂ.'));
        else await new Promise((r) => setTimeout(r, 2500));
      }
      if (live) setChecking(false);
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkId]);

  // Opening the Plan page: quietly ask again about unfinished payments with a link from the last
  // 14 days (newest 3), through the same check. No message if Razorpay doesn't answer.
  useEffect(() => {
    if (!owner) return;
    let live = true;
    (async () => {
      const since = new Date(Date.now() - 14 * 864e5).toISOString();
      const { data, error } = await supabase.from('saas_payments').select('id').eq('centre_id', centre.id).eq('status', 'created')
        .not('link_id', 'is', null).gte('created_at', since).order('created_at', { ascending: false }).limit(3);
      if (error || !data) return;
      for (const row of data as { id: string }[]) {
        if (!live) return;
        if (row.id === checkId) continue;   // the return check above asks about this one
        try {
          const r = await checkPayment(centre.id, row.id);
          if (live && r.status === 'paid') await paidNow(r.paid_until);
        } catch { /* quiet: asked again next time the page opens */ }
      }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, centre.id]);

  // Pay sends what the sheet showed; the server compares it with a fresh quote before it makes the
  // link. If the dates or amount changed (a deadline passed while the sheet was open), the sheet
  // shows the new ones and says so; nothing is charged.
  const [changed, setChanged] = useState(false);
  async function choose(code: PlanCode, shown: Quote) {
    setErr(null); setChanged(false); setBusy(code);
    try {
      const ret = `${window.location.origin}/s/${centre.slug}/plan`;
      const { url } = await startPayment(centre.id, code, period, ret,
        { start: shown.start, end: shown.end, amount_paise: shown.cash, starts_at_payment: shown.starts_at_payment === true });
      window.location.assign(url);
    } catch (e) {
      setBusy(null);
      if (/dates or amount changed/.test(String((e as Error)?.message ?? e))) {
        setChanged(true);
        await qc.invalidateQueries({ queryKey: ['saas-quote', centre.id, code, period] });
      } else setErr(errorMessage(e));
    }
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
      <div className="page-head"><h1>{t('Plan', 'പ്ലാൻ')}</h1></div>

      <section className={`card plan-now ${ok ? '' : 'ended'}`} data-testid="plan-now">
        <div className="plan-now-head">
          <div>
            <span className="muted plan-k">{t('Your plan', 'നിങ്ങളുടെ പ്ലാൻ')}</span>
            <b className="plan-name">XS Arena {PLAN_LABEL[plan]}{trial ? t(' · free trial', ' · ഫ്രീ ട്രയൽ') : ''}</b>
            <span className={ok ? 'muted' : 'plan-bad'}>
              {subscription?.notice ? statusWords(subscription.notice, lang)
                : !ok ? t('Ended. You can still see and export everything; choose a plan to make changes again.', 'കഴിഞ്ഞു. എല്ലാം കാണാനും ഡൗൺലോഡ് ചെയ്യാനും പറ്റും; വീണ്ടും മാറ്റങ്ങൾ വരുത്താൻ ഒരു പ്ലാൻ എടുക്കൂ.')
                : trial ? `${daysLeft === 0 ? t('Ends today', 'ഇന്ന് തീരും') : daysLeft === 1 ? t('Ends tomorrow', 'നാളെ തീരും') : t(`${daysLeft ?? 0} days left`, `${daysLeft ?? 0} ദിവസം കൂടി`)} · ${t('ends', 'തീരുന്നത്')} ${dateText(endIso!)}`
                : endIso ? `${t('Paid until', 'പണം അടച്ചത്')} ${dateText(endIso)}${subscription?.period === 'year' ? t(' · yearly', ' · വർഷത്തേക്ക്') : subscription?.period === 'month' ? t(' · monthly', ' · മാസത്തേക്ക്') : ''}`
                : t('Active', 'ആക്റ്റീവ്')}
            </span>
          </div>
          {trial && ok && <span className="badge ok">{t('Trial', 'ട്രയൽ')}</span>}
        </div>
        {u && (
          <div className="plan-usage">
            <Meter lang={lang} label={t('Tables, consoles & tracks', 'ടേബിൾ, കൺസോൾ, ട്രാക്ക്')} used={u.resources} limit={lim('resources')} />
            <Meter lang={lang} label={t('Staff logins', 'സ്റ്റാഫ് ലോഗിൻ')} used={u.staff} limit={lim('staff_logins')} />
            {lim('xs_ai') !== undefined && <Meter lang={lang} label={t('XS AI this month', 'ഈ മാസം XS AI')} used={u.ai_used} limit={lim('xs_ai')} />}
          </div>
        )}
      </section>

      {checking && <Notice tone="info">{t('Checking your payment with Razorpay…', 'Razorpay-യിൽ പേയ്മെന്റ് നോക്കുന്നു…')}</Notice>}
      {err && <Notice tone="bad">{err}</Notice>}

      <div className="plan-head">
        <h2>{trial || !ok ? t('Choose your plan', 'പ്ലാൻ തിരഞ്ഞെടുക്കൂ') : t('Change or renew', 'മാറ്റുക അല്ലെങ്കിൽ പുതുക്കുക')}</h2>
        <Segmented label={t('Billing period', 'കാലാവധി')} value={period} onChange={setPeriod}
          options={[{ value: 'month', label: t('Monthly', 'മാസത്തേക്ക്') }, { value: 'year', label: t('Yearly · 2 months free', 'വർഷത്തേക്ക് · 2 മാസം ഫ്രീ') }]} />
      </div>

      <div className="plan-tiers">
        {list.map((p) => {
          const current = !trial && ok && p.code === plan;
          return (
            <article key={p.code} className={`plan-tier ${p.code}`} data-testid={`plan-${p.code}`}>
              {p.code === 'pro' && <span className="plan-badge">{t('Recommended', 'ശുപാർശ ചെയ്യുന്നത്')}</span>}
              <span className="tn">{p.name}</span>
              <b className="tp">{rupees(price(p))}</b>
              <span className="tper">{period === 'year' ? t('per year', 'ഒരു വർഷത്തേക്ക്') : t('per month', 'ഒരു മാസത്തേക്ക്')}</span>
              <span className="tl">{lang === 'ml' ? TAGLINE_ML[p.tagline ?? ''] ?? p.tagline : p.tagline}</span>
              {owner ? (
                <button className={`btn ${p.code === 'pro' ? 'primary' : ''}`} disabled={!!busy || checking}
                  onClick={() => { setErr(null); setPaying(p.code); }} data-testid={`choose-${p.code}`}>
                  {busy === p.code ? t('Opening Razorpay…', 'Razorpay തുറക്കുന്നു…') : current ? t('Renew', 'പുതുക്കുക') : t(`Choose ${p.name}`, `${p.name} എടുക്കാം`)}
                </button>
              ) : <span className="muted tsm">{current ? t('Current plan', 'ഇപ്പോഴത്തെ പ്ലാൻ') : ''}</span>}
            </article>
          );
        })}
      </div>
      {gap > 0 && <p className="plan-gap">{lang === 'ml'
        ? <>Growth-നേക്കാൾ <b>{rupees(gap)}</b> മാത്രം കൂടുതൽ: Pro-യിൽ പരിധികളില്ല, XS AI പരിധിയില്ലാതെ, TV ബോർഡും.</>
        : <>Pro is only <b>{rupees(gap)}</b> more than Growth — no limits, unlimited XS AI and the TV board.</>}</p>}
      {!owner && <Notice tone="info">{t('Only the owner can pay for XS Arena.', 'XS Arena-യ്ക്ക് ഉടമയ്ക്ക് മാത്രമേ പണം അടയ്ക്കാൻ പറ്റൂ.')}</Notice>}

      <section className="card flush">
        <table className="plan-cmp">
          <thead><tr><th />{list.map((p) => <td key={p.code} className={p.code === 'pro' ? 'pro' : ''}>{p.name}</td>)}</tr></thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r.feature}>
                <th>{lang === 'ml' ? r.ml : r.label}</th>
                {list.map((p) => {
                  const f = feat(p.code, r.feature);
                  const cell = !f ? <Minus size={16} className="no" aria-label={t('Not included', 'ഇല്ല')} />
                    : r.kind === 'flag' || f.limit_value === null
                      ? (r.kind === 'limit' ? t('Unlimited', 'പരിധിയില്ല') : <Check size={18} className="yes" aria-label={t('Included', 'ഉണ്ട്')} />)
                      : r.feature === 'xs_ai' && p.code === 'pro' ? t('Unlimited*', 'പരിധിയില്ല*')
                      : r.feature === 'resources' ? t(`Up to ${f.limit_value}`, `${f.limit_value} വരെ`)
                      : `${f.limit_value}${r.unit ? (lang === 'ml' ? r.unit[1] : r.unit[0]) : ''}`;
                  return <td key={p.code} className={p.code === 'pro' ? 'pro' : ''}>{cell}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted tsm plan-foot">{t('*Fair use, about 3,000 AI commands a month. Prices per centre. A new period starts when the current one ends — trial days you have left are kept.',
          '*ന്യായമായ ഉപയോഗം: മാസം ഏകദേശം 3,000 AI കമാൻഡ്. വില ഓരോ സെന്ററിനും. ഇപ്പോഴത്തേത് തീരുമ്പോഴാണ് പുതിയ കാലാവധി തുടങ്ങുന്നത് — ബാക്കിയുള്ള ട്രയൽ ദിവസങ്ങൾ നഷ്ടപ്പെടില്ല.')}</p>
      </section>

      <p className="muted tsm plan-secure"><ShieldCheck size={16} /> {t('Pay by UPI, card or net banking on Razorpay. XS Arena never sees your card or bank details.',
        'Razorpay-യിൽ UPI, കാർഡ്, നെറ്റ് ബാങ്കിങ് വഴി അടയ്ക്കാം. നിങ്ങളുടെ കാർഡ്, ബാങ്ക് വിവരങ്ങൾ XS Arena കാണില്ല.')}</p>

      {paying && (
        <PaySheet lang={lang} centreId={centre.id} plan={list.find((x) => x.code === paying)!} period={period} trial={trial}
          busy={busy === paying} changed={changed} error={err} onPay={(q) => void choose(paying, q)} onClose={() => { setPaying(null); setChanged(false); }} />
      )}

      {owner && !!payments.data?.length && (
        <section className="card stack">
          <h2>{t('Payments', 'പേയ്മെന്റുകൾ')}</h2>
          <ul className="list flush">
            {payments.data.map((p) => (
              <li key={p.id} className="item row" style={{ justifyContent: 'space-between' }}>
                <span>{PLAN_LABEL[p.plan]} · {p.period === 'year' ? t('1 year', '1 വർഷം') : t('1 month', '1 മാസം')}<br /><span className="muted tsm">{t('Paid', 'അടച്ചത്')} {p.paid_at ? dateText(p.paid_at) : ''}{p.period_end ? ` · ${t('until', 'വരെ:')} ${dateText(p.period_end)}` : ''}</span></span>
                <b>{rupees(p.amount_paise)}</b>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

type Quote = { kind: 'new' | 'renewal' | 'upgrade'; start: string; end: string; list: number; credit: number; cash: number; bonus_seconds: number;
  starts_at_payment?: boolean; valid_until?: string | null };
const whenText = (iso: string, lang: Lang) => (lang === 'ml' ? dateTimeMl(iso) : dateTimeEn(iso)) + ` ${istParts(iso).year}`;

/** Before paying: the real start, end and amount (the same quote the payment uses), then the Pay button. */
function PaySheet({ lang, centreId, plan, period, trial, busy, changed, error, onPay, onClose }: {
  lang: Lang; centreId: string; plan: Plan; period: Period; trial: boolean; busy: boolean; changed: boolean; error: string | null;
  onPay: (shown: Quote) => void; onClose: () => void;
}) {
  const t = tr(lang);
  const quote = useQuery({
    queryKey: ['saas-quote', centreId, plan.code, period],
    queryFn: () => rpc<Quote>('quote_saas_payment', { p_centre: centreId, p_plan: plan.code, p_period: period }),
    staleTime: 0, gcTime: 0,
  });
  const q = quote.data;
  const [now] = useState(() => Date.now());
  return (
    <Sheet title={`${plan.name} · ${period === 'year' ? t('1 year', '1 വർഷം') : t('1 month', '1 മാസം')}`} onClose={onClose}>
      {quote.isPending && <Loading rows={3} />}
      {quote.error && <Notice tone="bad">{errorMessage(quote.error)}</Notice>}
      {changed && <Notice tone="bad"><span data-testid="pay-changed">{t('The dates or amount changed since this page opened. Please check the new ones below.',
        'ഈ പേജ് തുറന്ന ശേഷം തീയതിയോ തുകയോ മാറി. താഴെയുള്ള പുതിയവ നോക്കൂ.')}</span></Notice>}
      {error && <Notice tone="bad">{error}</Notice>}
      {q && (
        <div className="stack pay-sheet" data-testid="pay-sheet">
          {/* a start "when you pay" moves with the clock, so only its day is shown (it holds until midnight) */}
          <dl className="pay-dates">
            <div><dt>{t('Starts', 'തുടങ്ങുന്നത്')}</dt><dd data-testid="pay-start">{q.starts_at_payment
              ? (Math.abs(Date.parse(q.start) - now) < 3_600_000 ? t(`Today, when you pay`, 'ഇന്ന്, പണം അടയ്ക്കുമ്പോൾ') : dateIn(q.start, lang))
              : whenText(q.start, lang)}</dd></div>
            <div><dt>{t('Ends', 'തീരുന്നത്')}</dt><dd data-testid="pay-end">{q.starts_at_payment ? dateIn(q.end, lang) : whenText(q.end, lang)}</dd></div>
            <div><dt>{t('You pay', 'അടയ്ക്കേണ്ടത്')}</dt><dd className="num" data-testid="pay-amount">{rupees(q.cash)}</dd></div>
          </dl>
          <ul className="pay-why muted">
            {Date.parse(q.start) > now + 60_000 && <li>{trial ? t('Your free trial stays until it starts.', 'അതു തുടങ്ങുന്നതു വരെ ഫ്രീ ട്രയൽ തുടരും.') : t('Your current plan stays until it starts.', 'അതു തുടങ്ങുന്നതു വരെ ഇപ്പോഴത്തെ പ്ലാൻ തുടരും.')}</li>}
            {Date.parse(q.start) < now - 60_000 && <li>{t(`It starts ${dayWord(now - Date.parse(q.start), lang)} back: the extra days after your plan ended are counted.`,
              `${dayWord(now - Date.parse(q.start), lang)} മുമ്പ് മുതലാണ് തുടങ്ങുന്നത്: പ്ലാൻ തീർന്ന ശേഷം കിട്ടിയ അധിക ദിവസങ്ങൾ കണക്കിൽ വരും.`)}</li>}
            {q.credit > 0 && q.cash < q.list && <li>{t(`${rupees(q.credit)} not yet used on your current plan comes off the price of ${rupees(q.list)}.`,
              `ഇപ്പോഴത്തെ പ്ലാനിൽ ഉപയോഗിക്കാത്ത ${rupees(q.credit)} ${rupees(q.list)} വിലയിൽ നിന്ന് കുറയ്ക്കും.`)}</li>}
            {q.bonus_seconds > 0 && <li>{t(`Your unused ${rupees(q.credit)} adds ${dayWord(q.bonus_seconds * 1000, lang)} to ${plan.name}.`,
              `ഉപയോഗിക്കാത്ത ${rupees(q.credit)} കൊണ്ട് ${plan.name}-ൽ ${dayWord(q.bonus_seconds * 1000, lang)} കൂടുതൽ കിട്ടും.`)}</li>}
            <li>{t('Nothing renews by itself. No GST is added.', 'തനിയെ ഒന്നും പുതുക്കില്ല. GST ചേർക്കുന്നില്ല.')}</li>
          </ul>
          <button className="btn primary block" disabled={busy || quote.isFetching} onClick={() => onPay(q)} data-testid="pay-go">
            {busy ? t('Opening Razorpay…', 'Razorpay തുറക്കുന്നു…') : t(`Pay ${rupees(q.cash)} on Razorpay`, `Razorpay-യിൽ ${rupees(q.cash)} അടയ്ക്കാം`)}</button>
        </div>
      )}
    </Sheet>
  );
}

function Meter({ lang, label, used, limit }: { lang: Lang; label: string; used: number; limit: number | undefined }) {
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div className="meter">
      <div className="meter-top"><span>{label}</span><b>{used}{limit !== undefined ? (lang === 'ml' ? ` / ${limit}` : ` of ${limit}`) : ''}</b></div>
      {limit !== undefined && <div className="meter-bar" role="progressbar" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used} aria-label={label}><i style={{ width: `${pct}%` }} className={pct >= 100 ? 'full' : pct >= 80 ? 'near' : ''} /></div>}
      {limit === undefined && <span className="muted tsm">{lang === 'ml' ? 'പരിധിയില്ല' : 'Unlimited'}</span>}
    </div>
  );
}
