import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Eye, EyeOff } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../../app/auth';
import { Collapse, Logo, Notice, Segmented, useToast } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { DEMO_EMAIL, DEMO_MAILTO, SIGNUP_OPEN } from '../../lib/flags';
import { isUsername, loginEmail } from '../../lib/staffLogin';
import { rpc, supabase } from '../../lib/supabase';
import './auth.css';

const appUrl = () => new URL(import.meta.env.BASE_URL, window.location.origin).toString();
const icon = `${import.meta.env.BASE_URL}brand/icon-512.png`;

/** Apple-style centred column: app icon, large title, grouped fields. */
function AuthLayout({ children, back = true }: { children: ReactNode; back?: boolean }) {
  return (
    <div className="ios-auth">
      {back && (
        <Link className="ios-back" to="/" aria-label="Back to home"><ChevronLeft size={22} /> Home</Link>
      )}
      <main className="ios-auth-col">
        <img className="app-icon" src={icon} alt="XS Arena" width={76} height={76} />
        {children}
      </main>
      <footer className="ios-auth-foot"><Logo width={96} /></footer>
    </div>
  );
}

/** One row of an iOS grouped form; the label floats up while typing. */
function Row({ label, type = 'text', value, onChange, autoComplete, inputMode, trailing, tabIndex }: {
  label: string; type?: string; value: string; onChange: (v: string) => void; autoComplete?: string;
  inputMode?: 'email' | 'tel' | 'text'; trailing?: ReactNode; tabIndex?: number;
}) {
  const id = useId();
  return (
    <div className="g-row">
      <input id={id} className="g-input" type={type} value={value} placeholder=" " autoComplete={autoComplete}
        inputMode={inputMode} onChange={(e) => onChange(e.target.value)} tabIndex={tabIndex} />
      <label htmlFor={id}>{label}</label>
      {trailing}
    </div>
  );
}

function PasswordRow({ value, onChange, autoComplete, tabIndex }: {
  value: string; onChange: (v: string) => void; autoComplete: string; tabIndex?: number;
}) {
  const [show, setShow] = useState(false);
  return (
    <Row label="Password" type={show ? 'text' : 'password'} value={value} onChange={onChange} autoComplete={autoComplete} tabIndex={tabIndex}
      trailing={
        <button type="button" className="g-eye" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} tabIndex={tabIndex}>
          {show ? <EyeOff size={19} /> : <Eye size={19} />}
        </button>
      } />
  );
}

type Provider = 'google' | 'azure';
const PROVIDERS: { id: Provider; label: string; mark: ReactNode }[] = [
  { id: 'google', label: 'Continue with Google', mark: (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
  ) },
  { id: 'azure', label: 'Continue with Microsoft', mark: (
    <svg width="17" height="17" viewBox="0 0 21 21" aria-hidden><path fill="#F25022" d="M1 1h9v9H1z"/><path fill="#7FBA00" d="M11 1h9v9h-9z"/><path fill="#00A4EF" d="M1 11h9v9H1z"/><path fill="#FFB900" d="M11 11h9v9h-9z"/></svg>
  ) },
];

/** Google / Microsoft buttons — each appears only once its provider is switched on in Supabase Auth. */
function SocialButtons({ onError }: { onError: (m: string) => void }) {
  const [on, setOn] = useState<Provider[]>([]);
  useEffect(() => {
    let live = true;
    fetch(`${import.meta.env.VITE_SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY } })
      .then((r) => r.json())
      .then((s) => { if (live) setOn(PROVIDERS.map((p) => p.id).filter((id) => s?.external?.[id])); })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  if (!on.length) return null;
  async function go(provider: Provider) {
    const { error } = await supabase.auth.signInWithOAuth({
      provider, options: { redirectTo: appUrl(), scopes: provider === 'azure' ? 'openid email profile' : undefined },
    });
    if (error) onError(errorMessage(error));
  }
  return (
    <div className="social" data-testid="social-login">
      <div className="or"><span>or</span></div>
      {PROVIDERS.filter((p) => on.includes(p.id)).map((p) => (
        <button key={p.id} type="button" className="btn block xl social-btn" onClick={() => go(p.id)} data-testid={`login-${p.id}`}>
          {p.mark}<span>{p.label}</span>
        </button>
      ))}
    </div>
  );
}

/** An email link that failed (expired, already used) lands here as ?link_error=<code>. */
function linkErrorMessage(code: string | null): string | null {
  if (!code) return null;
  if (code === 'otp_expired') return 'That email link has expired. Sign in below — if your email isn\u2019t confirmed yet, you can get a new link.';
  return 'That sign-in link didn\u2019t work. Please try again.';
}

/** Only same-site paths, so a crafted ?next= can't send people to another website. */
function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/';
}

export function LoginPage() {
  const { session } = useAuth();
  const [params] = useSearchParams();
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>(params.get('mode') === 'signup' ? 'signup' : 'signin');
  const closed = mode === 'signup' && !SIGNUP_OPEN;
  // Staff logins arrive as /login?u=<username> from the WhatsApp message.
  const [email, setEmail] = useState(params.get('u') ?? '');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(linkErrorMessage(params.get('link_error')));
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);

  async function resendConfirm() {
    setBusy(true); setError(null);
    const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: appUrl() } });
    setBusy(false);
    if (error) { setError(errorMessage(error)); return; }
    setUnconfirmed(false);
    setSent(`New link sent to ${email.trim()}. Open it within an hour (check Spam too), then sign in.`);
  }

  if (session) return <Navigate to={safeNext(params.get('next'))} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setUnconfirmed(false);
    setBusy(true);
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email: loginEmail(email), password });
        if (error) {
          if (isUsername(email) && /Invalid login credentials/i.test(error.message)) throw new Error('Username or password is incorrect');
          if (error.code === 'email_not_confirmed' || /Email not confirmed/i.test(error.message)) setUnconfirmed(true);
          throw error;
        }
      } else if (mode === 'signup') {
        if (password.length < 8) throw new Error('Password should be at least 8 characters');
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { display_name: name.trim() }, emailRedirectTo: appUrl() },
        });
        if (error) throw error;
        if (!data.session) setSent(`Account created. Check ${email.trim()} for a confirmation link (look in Spam too), then sign in.`);
      } else {
        if (isUsername(email)) throw new Error('Staff passwords are reset by the centre owner. Ask them for a new one.');
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: appUrl() });
        if (error) throw error;
        setSent(`If ${email.trim()} has an account, a reset link is on its way.`);
      }
    } catch (err) {
      const e = err as { code?: string; message?: string };
      if (mode === 'reset' && (e?.code === 'over_email_send_rate_limit' || /only request this after|rate limit/i.test(e?.message ?? ''))) {
        setError('A reset link was just sent. Check your email (and Spam), or wait a minute to ask again.');
      } else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const title = mode === 'signin' ? 'Sign in to XS Arena' : mode === 'signup' ? (SIGNUP_OPEN ? 'Create your account' : 'New to XS Arena?') : 'Reset password';
  const sub = mode === 'signin' ? 'Welcome back.' : mode === 'signup' ? (SIGNUP_OPEN ? '14 days free. Every feature.' : 'Coming soon for new centres.') : 'We’ll email you a link.';
  const action = mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send link';
  const ready = !!email && (mode === 'reset' || !!password) && (mode !== 'signup' || !!name.trim());

  return (
    <AuthLayout>
      <div className="ios-titles">
        <h1 key={title} className="swap">{title}</h1>
        <p key={sub} className="swap muted">{sub}</p>
      </div>

      {mode !== 'reset' && SIGNUP_OPEN && (
        <Segmented
          label="Account"
          value={mode}
          onChange={(v) => { setMode(v); setError(null); setSent(null); }}
          options={[{ value: 'signin', label: 'Sign in' }, { value: 'signup', label: 'Create account' }]}
        />
      )}

      {closed ? (
        <div className="stack signup-closed">
          <Notice tone="info">XS Arena is opening to new centres soon. Email <a href={DEMO_MAILTO}>{DEMO_EMAIL}</a> for a demo.</Notice>
          <a className="btn primary block" href={DEMO_MAILTO}>Get a demo</a>
          <button type="button" className="btn ghost block" onClick={() => { setMode('signin'); setError(null); }}>I have an account — sign in</button>
        </div>
      ) : sent ? (
        <Notice tone="ok">{sent}</Notice>
      ) : (
        <form className="ios-form" onSubmit={submit} noValidate>
          <div className="group">
            <Collapse open={mode === 'signup'}>
              <Row label="Your name" value={name} onChange={setName} autoComplete="name" tabIndex={mode === 'signup' ? 0 : -1} />
            </Collapse>
            <Row label={mode === 'signin' ? 'Email or username' : 'Email'} type="email" inputMode="email"
              value={email} onChange={setEmail} autoComplete={mode === 'signin' ? 'username' : 'email'} />
            <Collapse open={mode !== 'reset'}>
              <PasswordRow value={password} onChange={setPassword} tabIndex={mode !== 'reset' ? 0 : -1}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} />
            </Collapse>
          </div>
          {mode === 'signup' && <p className="g-note">Use at least 8 characters.</p>}
          {error && <Notice tone="bad">{error}</Notice>}
          {unconfirmed && mode === 'signin' && (
            <button type="button" className="btn block" onClick={resendConfirm} disabled={busy} data-testid="resend-confirm">Send a new confirmation link</button>
          )}
          <button className="btn primary block xl" disabled={busy || !ready}>
            {busy ? <span className="spinner" /> : <span key={action} className="swap">{action}</span>}
          </button>
        </form>
      )}
      {!closed && !sent && mode !== 'reset' && <SocialButtons onError={setError} />}

      {mode === 'signin' && !sent && (
        <button type="button" className="text-link" onClick={() => { setMode('reset'); setError(null); }}>Forgot password?</button>
      )}
      {mode === 'reset' && (
        <button type="button" className="text-link" onClick={() => { setMode('signin'); setSent(null); }}>Back to sign in</button>
      )}
    </AuthLayout>
  );
}

export function SetNewPassword() {
  const { clearRecovery } = useAuth();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => {
      if (password.length < 8) throw new Error('Password should be at least 8 characters');
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
    },
    onSuccess: () => { toast('Password updated'); clearRecovery(); },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <AuthLayout back={false}>
      <div className="ios-titles"><h1>New password</h1><p className="muted">Use at least 8 characters.</p></div>
      <form className="ios-form" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="group"><PasswordRow value={password} onChange={setPassword} autoComplete="new-password" /></div>
        {error && <Notice tone="bad">{error}</Notice>}
        <button className="btn primary block xl" disabled={save.isPending || password.length < 8}>Save password</button>
      </form>
    </AuthLayout>
  );
}

/** Staff logins made by an owner can't start their own centre. With no centre left (turned off), say so plainly. */
export function SetupCentre() {
  const { session } = useAuth();
  if (session?.user.app_metadata?.xs_staff_login) return <StaffNoAccess />;
  return <SetupCentreForm />;
}

function StaffNoAccess() {
  return (
    <AuthLayout>
      <div className="ios-titles">
        <h1>No access right now</h1>
        <p className="muted">Your login is turned off by the centre owner. Ask them to turn it back on.</p>
      </div>
      <button type="button" className="btn block" onClick={() => supabase.auth.signOut()}>Sign out</button>
    </AuthLayout>
  );
}

function SetupCentreForm() {
  const { session } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const create = useMutation({
    mutationFn: async () => {
      // Google / Microsoft sign-ups carry the person's name as full_name; keep it as the owner's display name.
      const meta = session?.user.user_metadata ?? {};
      const fromProvider = (meta.full_name || meta.name || '').trim();
      if (!meta.display_name && fromProvider) await supabase.auth.updateUser({ data: { display_name: fromProvider } });
      const id = await rpc<string>('create_centre', { p_name: name.trim(), p_phone: phone || null, p_city: city || null });
      const { data, error } = await supabase.from('centres').select('slug').eq('id', id).single();
      if (error) throw error;
      return data.slug as string;
    },
    onSuccess: async (slug) => {
      await qc.invalidateQueries({ queryKey: ['my-centres'] });
      navigate(`/s/${slug}`, { replace: true });
    },
  });
  return (
    <AuthLayout back={false}>
      <div className="ios-titles"><h1>Set up your centre</h1><p className="muted">Your 14-day trial starts now. Next, a few quick steps set up your tables, consoles and prices.</p></div>
      <form className="ios-form" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <div className="group">
          <Row label="Centre name" value={name} onChange={setName} autoComplete="organization" />
          <Row label="Centre phone (optional)" type="tel" inputMode="tel" value={phone} onChange={setPhone} autoComplete="tel" />
          <Row label="City (optional)" value={city} onChange={setCity} autoComplete="address-level2" />
        </div>
        {create.error && <Notice tone="bad">{errorMessage(create.error)}</Notice>}
        <button className="btn primary block xl" disabled={create.isPending || name.trim().length < 2}>
          {create.isPending ? <span className="spinner" /> : 'Create centre'}
        </button>
      </form>
      <button type="button" className="text-link" onClick={() => supabase.auth.signOut()}>Sign out</button>
    </AuthLayout>
  );
}
