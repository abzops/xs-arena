// Turns database and network errors into plain sentences for staff.
// Server rule messages (RAISE EXCEPTION) are shown as written.

type MaybeError = { message?: string; code?: string } | null | undefined;

export function errorMessage(error: unknown): string {
  const e = error as MaybeError;
  const raw = e?.message ?? (typeof error === 'string' ? error : '');

  const coded = raw.match(/^XS\d{3}:\s*(.+)$/s);
  if (coded) return capitalise(coded[1].trim());

  if (/Failed to fetch|NetworkError|Load failed/i.test(raw)) {
    return 'No connection. Check the internet and try again — nothing was saved.';
  }
  if (/Invalid login credentials/i.test(raw)) return 'Email or password is incorrect.';
  // A second "Create account" tap right after the first: the account exists and the email is on its way.
  if (e?.code === 'over_email_send_rate_limit' || /only request this after/i.test(raw)) {
    return 'We already sent you a confirmation email. Open it (check Spam too), tap the link, then sign in.';
  }
  if (/Email not confirmed/i.test(raw)) return 'Confirm your email first. Open the link we sent you (check Spam too), then sign in.';
  if (/User already registered/i.test(raw)) return 'An account with this email already exists. Sign in instead.';
  if (/Password should be/i.test(raw)) return 'Use a password of at least 8 characters.';
  if (/rate limit/i.test(raw)) return 'Too many attempts. Wait a minute and try again.';
  // Settings, customers and snacks are saved straight to their tables; after a plan ends the
  // database refuses the change (row-level security, plans 2026). Staff without the right
  // never see those edit buttons, so this is the plan.
  if (/row-level security/i.test(raw)) return 'Changes are paused because the XS Arena plan has ended. The owner can choose a plan in Settings → Plan.';
  if (e?.code === '42501' || /permission denied/i.test(raw)) return 'You do not have permission to do this.';
  // Business rules raised by the database (RAISE EXCEPTION) are written for people.
  if (e?.code === 'P0001' && raw) return capitalise(raw);
  if (/duplicate key/i.test(raw)) return 'This already exists.';
  // Validation errors thrown in the app itself.
  if (error instanceof Error && !e?.code && raw && raw.length < 160) return capitalise(raw);
  return 'Something went wrong. Please try again.';
}

function capitalise(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
