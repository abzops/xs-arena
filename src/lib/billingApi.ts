// Calls the arena-billing Edge Function (Razorpay payment links for XS Arena plans).
import { supabase } from './supabase';
import type { PlanCode } from './types';

export type Period = 'month' | 'year';

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('arena-billing', { body });
  if (error) {
    let msg = 'Something went wrong. Please try again.';
    try { const b = await (error as { context?: Response }).context?.json(); if (b?.error) msg = String(b.error).replace(/^XS\d{3}:\s*/, ''); } catch { /* not JSON */ }
    if (/Failed to fetch|NetworkError|Load failed/i.test(error.message)) msg = 'No connection. Check the internet and try again.';
    throw new Error(msg);
  }
  return data as T;
}

/** Makes a Razorpay payment link. What the pay sheet showed goes along: the server makes the link only if a fresh quote still says the same. */
export type Shown = { start: string; end: string; amount_paise: number; starts_at_payment: boolean };
export const startPayment = (centreId: string, plan: PlanCode, period: Period, returnUrl: string, shown: Shown) =>
  call<{ payment_id: string; url: string }>({ action: 'start', centre_id: centreId, plan, period, return_url: returnUrl,
    expect_start: shown.start, expect_end: shown.end, expect_amount: shown.amount_paise, expect_starts_at_payment: shown.starts_at_payment });

/** After Razorpay sends the owner back: asks Razorpay whether it's paid and applies it. */
export const checkPayment = (centreId: string, paymentId: string) =>
  call<{ status: 'created' | 'paid' | 'expired' | 'cancelled'; paid_until?: string }>({ action: 'check', centre_id: centreId, payment_id: paymentId });

/** The plan-end notice from centre_context (migration 0035). Dates are the server's, India time. */
export type EndNotice = {
  kind: 'trial' | 'plan'; stage: 'ending' | 'pay_by' | 'last_day' | 'view_only';
  ends_at: string; days_left: number | null; pay_by: string; extra_days: number; today: string;
};
