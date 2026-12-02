import { ArrowUp, Check, Mic } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Logo } from '../../components/ui';
import { primaryCta, SIGNUP_OPEN } from '../../lib/flags';
import { AiOrb } from '../ai/Orb';
import './landing.css';

// Interim landing page for XS Arena. The full owner-first page (live floor demo,
// receipt, WhatsApp, TV display) is built on Day 8 of the implementation plan.

const BRAND = `${import.meta.env.BASE_URL}brand/`;

const GROUPS: [string, string[]][] = [
  ['At the front desk', [
    'Your real floor: pool, snooker, PS5 and RC tracks where they actually are',
    'Walk-ins in ten seconds: tap a table, type the phone number, start',
    'Live timers, “free until” times and a waiting list',
    'Alerts on staff phones when time is almost up',
  ]],
  ['Billing', [
    'Per minute, per hour, per frame or per slot — with peak and happy-hour rates',
    'One bill for the whole group: tables, consoles and snacks',
    'UPI QR with the exact amount, split bills, cash and card',
    'Receipt on WhatsApp with in-time and out-time',
  ]],
  ['For owners', [
    'Today’s sales and busy tables on your phone',
    'Expenses and real net profit for the month',
    'Shift close that shows if cash is missing',
    'Owner, manager and front-desk logins with the right limits',
  ]],
];

function Mark({ dark = true }: { dark?: boolean }) {
  return (
    <span className={`lp-mark ${dark ? 'on-dark' : ''}`}>
      <img src={`${BRAND}${dark ? 'badge-white' : 'badge-black'}.svg`} alt="" width={30} height={30} />
      <span>XS Arena</span>
    </span>
  );
}

export function LandingPage() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    document.title = 'XS Arena — Run your gaming centre from your phone';
    const on = () => setScrolled(window.scrollY > 24);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);

  return (
    <div className="lp">
      <header className={`lp-nav ${scrolled ? 'scrolled' : ''}`}>
        <div className="lp-wrap lp-nav-in">
          <Link to="/" aria-label="XS Arena home"><Mark /></Link>
          <nav className="lp-links" aria-label="Sections">
            <a href="#xs-ai">XS AI</a><a href="#features">Features</a><a href="#start">Getting started</a>
          </nav>
          <div className="lp-nav-actions">
            <Link className="lp-signin" to="/login">Sign in</Link>
            <Cta className="btn primary on-dark small-phone" short />
          </div>
        </div>
      </header>

      <section className="lp-hero">
        <div className="lp-wrap">
          <div className="lp-hero-copy">
            <a href="#xs-ai" className="lp-ai-pill rise" style={{ ['--d' as string]: '0ms' }}><AiOrb size={20} /><span className="lp-ai-pill-text">New: <b>XS AI</b><span className="hide-phone"> — just say it, in English or മലയാളം</span><span className="show-phone"> · talk in English or മലയാളം</span></span></a>
            <h1 className="rise" style={{ ['--d' as string]: '40ms' }}>Snooker, PS5, RC tracks. One app runs it all.</h1>
            <div className="lp-hero-side">
              <p className="rise" style={{ ['--d' as string]: '160ms' }}>
                Every table, console and track on one live floor. Timers, bills, snacks and expenses — and today’s money on your phone wherever you are.
              </p>
              <div className="row rise" style={{ ['--d' as string]: '260ms' }}>
                <Cta className="btn primary on-dark lg" long />
                <Link className="btn on-dark lg" to="/login">Sign in</Link>
              </div>
              <p className="lp-hero-note rise" style={{ ['--d' as string]: '320ms' }}>{SIGNUP_OPEN ? 'No card needed. Nothing to install.' : 'Nothing to install. We set up your centre with you.'}</p>
            </div>
          </div>
        </div>
      </section>

      <section className="lp-facts" aria-label="At a glance">
        <div className="lp-wrap lp-facts-in">
          <p><b>Nothing to install</b>Works on the phone, tablet, laptop or TV you have</p>
          <p><b>Keeps running offline</b>Timers don’t stop if the internet drops</p>
          <p><b>English and Malayalam</b>For customer messages on WhatsApp</p>
          <p><b>Each centre’s records kept separate</b>Only your own team sees your centre</p>
        </div>
      </section>

      <section id="xs-ai" className="lp-section lp-ai">
        <div className="lp-wrap lp-ai-in">
          <div className="lp-ai-copy">
            <p className="lp-ai-eyebrow"><AiOrb size={28} /> Meet XS AI</p>
            <h2>Just say it. <span className="xsai-word">XS AI does the rest.</span></h2>
            <p>Your centre’s own assistant, built into XS Arena. Speak or type in English or മലയാളം — start a table, add snacks, extend a game, or ask how today is going. Nothing happens until you tap OK.</p>
            <ul className="ticks">
              <li><Check size={18} /> <span><b>At the desk:</b> “Snooker 1 start 1 hour, 2 players”</span></li>
              <li><Check size={18} /> <span><b>For owners:</b> “Today’s collection?” “Net profit this month?”</span></li>
              <li><Check size={18} /> <span><b>Set up:</b> “4 pool, 2 snooker, 6 PS5” draws your first floor</span></li>
              <li><Check size={18} /> <span>Answers come from your own numbers — no guessing, no extra cost</span></li>
            </ul>
          </div>
          <div className="lp-ai-demo" aria-label="XS AI example conversation">
            <div className="lp-ai-head"><AiOrb size={36} /> <b className="xsai-word">XS AI</b></div>
            <p className="lp-ai-q">today’s collection?</p>
            <div className="lp-ai-a"><span className="xsai-big">₹8,450</span><span className="xsai-sub">Today so far · 23 bills</span></div>
            <p className="lp-ai-q">Snooker 1 start 1 hour, 2 players</p>
            <div className="lp-ai-card"><span className="xsai-card-label">Needs your OK</span><b>Start Snooker 1 for 1h · 2 players</b>
              <span className="lp-ai-btns"><span className="lp-ai-btn">Cancel</span><span className="lp-ai-btn ok"><Check size={16} /> OK, do it</span></span></div>
            <div className="lp-ai-bar"><span className="lp-ai-mic"><Mic size={18} /></span><span className="muted">Ask or tell XS AI…</span><span className="lp-ai-send"><ArrowUp size={16} /></span></div>
          </div>
        </div>
      </section>

      <section id="features" className="lp-section">
        <div className="lp-wrap">
          <div className="lp-head">
            <h2>Built for mixed gaming centres.</h2>
            <p>Not a restaurant till with a timer taped on. XS Arena is made for places that rent tables, consoles and tracks by time.</p>
          </div>
          <div className="lp-groups">
            {GROUPS.map(([title, items]) => (
              <div key={title} className="lp-group">
                <h3>{title}</h3>
                <ul>{items.map((t) => <li key={t}>{t}</li>)}</ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="start" className="lp-section tint">
        <div className="lp-wrap">
          <div className="lp-head">
            <h2>Set up in one afternoon.</h2>
            <ul className="ticks dark-ink">
              <li><Check size={18} /> {SIGNUP_OPEN ? 'Sign up and name your centre' : 'Get a demo — we open your centre’s account'}</li>
              <li><Check size={18} /> Draw your floor and drop in your tables, consoles and tracks</li>
              <li><Check size={18} /> Add your prices and your team — and take the first walk-in</li>
            </ul>
            <p className="lp-live-link">Your customers get their own booking page. <a href="/b/xs-arena-demo" target="_blank" rel="noreferrer">See a live booking page →</a></p>
          </div>
        </div>
      </section>

      <section className="lp-section dark cta">
        <div className="lp-wrap">
          <div className="cta-in">
            <h2>Try it on this weekend’s rush.</h2>
            <p>{SIGNUP_OPEN ? '14 days, every feature, your own centre.' : 'See it on your own floor. We set it up with you.'}</p>
            <div className="row">
              <Cta className="btn primary on-dark lg" />
              <Link className="btn on-dark lg" to="/login">Sign in</Link>
            </div>
            <p className="cta-note">Questions first? Write to <a href="mailto:support@xelorsoft.com">support@xelorsoft.com</a></p>
          </div>
        </div>
      </section>

      <footer className="lp-foot">
        <div className="lp-wrap lp-foot-in">
          <div className="lp-foot-brand">
            <Mark dark={false} />
            <p>Floor, timers, billing and expenses for gaming centres.</p>
          </div>
          <nav aria-label="Footer">
            <a href="#features">Features</a>
            <a href="#start">Getting started</a>
            <Link to="/login">Sign in</Link>
          </nav>
          <nav aria-label="Xelorsoft">
            <a href="https://xelorsoft.com/">Xelorsoft</a>
            <a href="https://gym.xelorsoft.com">XS Gym</a>
            <a href="https://salon.xelorsoft.com">XS Salon</a>
            <a href="mailto:support@xelorsoft.com">support@xelorsoft.com</a>
          </nav>
        </div>
        <div className="lp-wrap lp-foot-base">
          <a href="https://xelorsoft.com/" aria-label="Xelorsoft"><Logo width={96} /></a>
          <span>© 2026 Xelorsoft</span>
        </div>
      </footer>
    </div>
  );
}

/** Main call to action: the free trial when sign-up is open, otherwise "Get a demo" by email. */
function Cta({ className, long = false, short = false }: { className: string; long?: boolean; short?: boolean }) {
  const c = primaryCta(SIGNUP_OPEN, long);
  // header button on small phones: "Free trial" so the logo, Sign in and the button sit on one line
  const label = short && c.label === 'Start free trial' ? <><span className="lp-cta-full">Start free trial</span><span className="lp-cta-short">Free trial</span></> : c.label;
  return c.external ? <a className={className} href={c.href}>{label}</a> : <Link className={className} to={c.href}>{label}</Link>;
}
