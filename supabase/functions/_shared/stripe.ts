// Shared Stripe + Supabase clients for Spannr's Edge Functions (Deno).
import Stripe from 'npm:stripe@23.2.0';
import { createClient } from 'npm:@supabase/supabase-js@2.47.10';

/** One Stripe client instance (no global API key). fetch-based for Deno. */
export const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY') ?? '', {
  httpClient: Stripe.createFetchHttpClient(),
});

/** Service-role database client: bypasses row-level security, server-side only. */
export const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

/** Spannr's fee on each card payment, as a fraction (default 0.5%). */
export const APP_FEE_RATE = Number(Deno.env.get('SPANNR_APP_FEE_PERCENT') ?? '0.5') / 100;

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

/** v2 capability status for taking card payments on direct charges. */
export async function cardPaymentsStatus(accountId: string): Promise<string> {
  try {
    const acct = await stripe.v2.core.accounts.retrieve(accountId, { include: ['configuration.merchant'] });
    const st = acct.configuration?.merchant?.capabilities?.card_payments?.status;
    if (st) return st;
  } catch (e) {
    console.log('v2 account read failed, using v1', (e as Error).message);
  }
  // Existing Stripe accounts connected with OAuth.
  const a = await stripe.accounts.retrieve(accountId);
  return a.charges_enabled && a.capabilities?.card_payments === 'active' ? 'active' : (a.capabilities?.card_payments ?? 'pending');
}

/** Marks a job paid by card (the change syncs to every device). */
export async function markJobPaid(businessId: string, jobId: string, paidAtIso: string) {
  const { data: job } = await admin.from('jobs').select('data').eq('business_id', businessId).eq('id', jobId).maybeSingle();
  if (!job) return;
  const d = job.data as Record<string, unknown>;
  // Stripe is the record of truth for a card payment: use its method and time, even if the
  // job was already marked paid by hand.
  if (d.status === 'paid' && d.paymentMethod === 'card' && d.paidAt === paidAtIso) return;
  const next = {
    ...d,
    status: 'paid',
    paymentMethod: 'card',
    paidAt: paidAtIso,
    invoicedAt: d.invoicedAt || paidAtIso,
  };
  await admin.from('jobs').update({ data: next, updated_at: Date.now() }).eq('business_id', businessId).eq('id', jobId);
}

const sha256 = async (text: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))))
    .map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Copies the business's logo and brand colour (Spannr Settings) to its Stripe account, so Stripe
 * invoices, the payment page, receipts and PDFs carry the mechanic's branding. Skips if unchanged.
 */
export async function syncBranding(businessId: string, accountId: string, currentHash: string | null) {
  const { data } = await admin.from('settings').select('data').eq('business_id', businessId).eq('id', 'settings').maybeSingle();
  const s = (data?.data ?? {}) as Record<string, any>;
  const color = /^#[0-9a-f]{6}$/i.test(s.brandColor ?? '') ? s.brandColor : '#f59e0b';
  const logo = typeof s.logo === 'string' ? s.logo : '';
  const hash = await sha256(color + '|' + logo);
  if (hash === currentHash) return;

  const branding: Record<string, string> = { primary_color: color, secondary_color: '#0f172a' };
  const m = logo.match(/^data:(image\/(png|jpeg|jpg));base64,(.+)$/);
  if (m) {
    const bytes = Uint8Array.from(atob(m[3]), (c) => c.charCodeAt(0));
    if (bytes.length <= 512 * 1024) {
      const file = await stripe.files.create(
        { purpose: 'business_logo', file: { data: bytes, name: 'logo.' + (m[2] === 'png' ? 'png' : 'jpg'), type: m[1] } } as any,
        { stripeAccount: accountId },
      );
      branding.logo = file.id;
    }
  }
  await stripe.accounts.update(accountId, { settings: { branding } });
  await admin.from('stripe_accounts').update({ branding_hash: hash }).eq('account_id', accountId);
}

/** Australian mobile in +61 format, or null. */
export function auMobile(phone: string | undefined): string | null {
  const d = (phone ?? '').replace(/\D/g, '');
  if (/^04\d{8}$/.test(d)) return '+61' + d.slice(1);
  if (/^614\d{8}$/.test(d)) return '+' + d;
  return null;
}

/** Queues a "payment received" text/email with the paid invoice link (sent by the messages pipeline). */
export async function queueReceipt(businessId: string, jobId: string, inv: { number?: string | null; total: number; hosted_invoice_url?: string | null; label?: string }, paidAtIso: string) {
  const [{ data: st }, { data: job }] = await Promise.all([
    admin.from('settings').select('data').eq('business_id', businessId).eq('id', 'settings').maybeSingle(),
    admin.from('jobs').select('data').eq('business_id', businessId).eq('id', jobId).maybeSingle(),
  ]);
  const s = (st?.data ?? {}) as Record<string, any>;
  if (s.notify?.receiptEnabled === false) return;
  // Automatic messages are a Pro-and-up feature.
  const { data: plan } = await admin.rpc('business_plan', { bid: businessId });
  if (!['pro', 'team', 'business', 'trial'].includes(String(plan))) return;
  const customerId = (job?.data as Record<string, any> | undefined)?.customerId;
  if (!customerId) return;
  const { data: c } = await admin.from('customers').select('data').eq('business_id', businessId).eq('id', customerId).maybeSingle();
  const cust = (c?.data ?? {}) as Record<string, any>;
  if (cust.noAutoMessages) return;
  const business = String(s.businessName || 'us');
  const first = String(cust.name || '').trim().split(/\s+/)[0] || 'there';
  const amount = '$' + (inv.total / 100).toFixed(2);
  const body = `Hi ${first}, thanks for your payment of ${amount} to ${business} for ${inv.number ?? 'your invoice'}. ${inv.label ?? 'Your paid invoice'}: ${inv.hosted_invoice_url ?? ''}`.trim();
  const rows = [] as Record<string, unknown>[];
  const sms = auMobile(cust.phone);
  if (sms) rows.push({ channel: 'sms', to_address: sms });
  if (cust.email) rows.push({ channel: 'email', to_address: String(cust.email).trim() });
  for (const r of rows) {
    await admin.from('notifications').insert({
      business_id: businessId, job_id: jobId, kind: 'receipt', booking_at: paidAtIso,
      subject: `Payment received – ${business}`, body, ...r,
    });
  }
}

/** Copies a Stripe subscription onto the business (plan, status, renewal date). */
export async function applySubscription(sub: any) {
  const businessId = sub?.metadata?.spannr_business_id;
  if (!businessId) return;
  const item = sub.items?.data?.[0];
  const m = String(item?.price?.lookup_key ?? '').match(/^spannr_(solo|pro|team|business)_(monthly|yearly)$/);
  const ended = ['canceled', 'incomplete_expired'].includes(sub.status);
  const periodEnd = item?.current_period_end ?? sub.current_period_end;
  await admin.from('businesses').update({
    plan: ended ? null : m?.[1] ?? null,
    plan_status: sub.status,
    plan_interval: m ? (m[2] === 'yearly' ? 'year' : 'month') : null,
    current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
    cancel_at_period_end: !!sub.cancel_at_period_end,
    stripe_subscription_id: ended ? null : sub.id,
  }).eq('id', businessId);
  // A referral discount used at checkout is spent once the subscription is live.
  const used = sub.metadata?.spannr_referral;
  if (sub.status === 'active' && used && !sub.metadata?.spannr_referral_done) {
    if (used === 'welcome') await admin.from('businesses').update({ referral_discount_used: true }).eq('id', businessId);
    if (used === 'credit') {
      const { data: b } = await admin.from('businesses').select('referral_credits').eq('id', businessId).maybeSingle();
      await admin.from('businesses').update({ referral_credits: Math.max(0, (b?.referral_credits ?? 1) - 1) }).eq('id', businessId);
    }
    await stripe.subscriptions.update(sub.id, { metadata: { spannr_referral_done: '1' } });
  }
}

// ---------- referrals: give a month, get a month ----------
const PLAN_MONTH_CENTS: Record<string, number> = { solo: 4900, pro: 7900, team: 11900, business: 18900 };

/** A one-off discount worth one month of the plan (so a yearly plan gets a month off, not a free year). */
export async function referralCoupon(plan: string, name: string) {
  return stripe.coupons.create({ amount_off: PLAN_MONTH_CENTS[plan] ?? 4900, currency: 'aud', duration: 'once', name, metadata: { spannr: 'referral' } });
}

/** When a referred business makes its first real payment: the referrer earns a month (off their next bill if subscribed). */
export async function rewardReferral(businessId: string) {
  const { data: ref } = await admin.rpc('referral_reward', { p_bid: businessId });
  if (!ref) return;
  const { data: r } = await admin.from('businesses').select('plan, plan_status, stripe_subscription_id, referral_credits').eq('id', ref).maybeSingle();
  if (r?.stripe_subscription_id && r.plan && ['active', 'past_due'].includes(r.plan_status ?? '') && (r.referral_credits ?? 0) > 0) {
    try {
      const sub = (await stripe.subscriptions.retrieve(r.stripe_subscription_id)) as any;
      const keep = (sub.discounts ?? []).map((d: any) => ({ discount: typeof d === 'string' ? d : d.id }));
      const coupon = await referralCoupon(r.plan, 'Referral reward – 1 month free');
      await stripe.subscriptions.update(sub.id, { discounts: [...keep, { coupon: coupon.id }] } as any);
      await admin.from('businesses').update({ referral_credits: r.referral_credits - 1 }).eq('id', ref);
    } catch (e) {
      console.error('referral reward on subscription failed – credit kept for later', e);
    }
  }
  await admin.rpc('push_to_business', {
    bid: ref, p_title: 'You earned a free month 🎉', p_body: 'A mechanic you referred just started paying for Spannr – your next month is on us.', p_url: '/settings/refer', p_admins_only: true,
  });
}

/** Checks an in-person (Tap to Pay) payment with Stripe; when it succeeded, marks the job paid and sends the receipt once. */
export async function settleTerminalPayment(accountId: string, paymentIntentId: string) {
  const pi = (await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge'] }, { stripeAccount: accountId })) as any;
  const charge = pi.latest_charge as { receipt_url?: string; created?: number } | null;
  const paidAt = pi.status === 'succeeded' ? new Date((charge?.created ?? Math.floor(Date.now() / 1000)) * 1000).toISOString() : null;
  const fields = { status: pi.status, receipt_url: charge?.receipt_url ?? null, paid_at: paidAt, updated_at: new Date().toISOString() };
  if (pi.status === 'succeeded') {
    // Only the first caller to flip it to succeeded marks the job paid and sends the receipt.
    const { data: won } = await admin.from('stripe_terminal_payments').update(fields)
      .eq('id', pi.id).neq('status', 'succeeded').select('business_id, job_id');
    const rec = won?.[0];
    if (rec) {
      await markJobPaid(rec.business_id, rec.job_id, paidAt!);
      await queueReceipt(rec.business_id, rec.job_id, { number: `Job #${pi.metadata?.spannr_job_number ?? ''}`.trim(), total: pi.amount, hosted_invoice_url: charge?.receipt_url ?? null, label: 'Your receipt' }, paidAt!);
      try { await saveJobCardFees(rec.business_id, rec.job_id); } catch (e) { console.error('card fees', e); }
    }
  } else {
    await admin.from('stripe_terminal_payments').update(fields).eq('id', pi.id).neq('status', 'succeeded');
  }
  return { status: pi.status, amount: pi.amount, receiptUrl: charge?.receipt_url ?? null, paidAt };
}

// ---------- Card fees on a job ----------


type Fees = { stripe_fee: number; application_fee: number; net: number };

async function feesForPaymentIntent(accountId: string, piId: string): Promise<Fees | null> {
  const pi = (await stripe.paymentIntents.retrieve(piId, { expand: ['latest_charge.balance_transaction'] }, { stripeAccount: accountId })) as any;
  const bt = pi?.latest_charge?.balance_transaction;
  if (!bt || typeof bt !== 'object') return null;
  const sum = (t: string) => (bt.fee_details ?? []).filter((f: any) => f.type === t).reduce((a: number, f: any) => a + f.amount, 0);
  return { stripe_fee: sum('stripe_fee') + sum('tax'), application_fee: sum('application_fee'), net: bt.net };
}

/** Card payments on a job, with Stripe's fee, Spannr's fee and what the business receives (fetched once, then stored). */
export async function jobPaymentFees(businessId: string, jobId: string) {
  const out: { kind: string; amount: number; stripe_fee: number | null; application_fee: number | null; net: number | null; paid_at: string | null }[] = [];
  const { data: taps } = await admin.from('stripe_terminal_payments').select('*')
    .eq('business_id', businessId).eq('job_id', jobId).eq('status', 'succeeded');
  for (const t of taps ?? []) {
    let f: Fees | null = t.stripe_fee == null ? null : { stripe_fee: t.stripe_fee, application_fee: t.application_fee, net: t.net };
    if (!f) {
      try {
        f = await feesForPaymentIntent(t.account_id, t.id);
        if (f) await admin.from('stripe_terminal_payments').update({ stripe_fee: f.stripe_fee, application_fee: f.application_fee, net: f.net }).eq('id', t.id);
      } catch (e) { console.error('fees (tap)', e); }
    }
    out.push({ kind: 'Tap to Pay', amount: t.amount, stripe_fee: f?.stripe_fee ?? null, application_fee: f?.application_fee ?? t.application_fee, net: f?.net ?? null, paid_at: t.paid_at });
  }
  const { data: invs } = await admin.from('stripe_invoices').select('*')
    .eq('business_id', businessId).eq('job_id', jobId).eq('status', 'paid');
  for (const i of invs ?? []) {
    let f: Fees | null = i.stripe_fee == null ? null : { stripe_fee: i.stripe_fee, application_fee: i.application_fee, net: i.net };
    if (!f) {
      try {
        const inv = (await stripe.invoices.retrieve(i.id, { expand: ['payments'] } as any, { stripeAccount: i.account_id })) as any;
        const p = inv?.payments?.data?.[0]?.payment?.payment_intent ?? inv?.payment_intent;
        const piId = typeof p === 'string' ? p : p?.id;
        if (piId) f = await feesForPaymentIntent(i.account_id, piId);
        if (f) await admin.from('stripe_invoices').update({ stripe_fee: f.stripe_fee, application_fee: f.application_fee, net: f.net }).eq('id', i.id);
      } catch (e) { console.error('fees (invoice)', e); }
    }
    out.push({ kind: `Invoice ${i.number ?? ''}`.trim(), amount: i.total, stripe_fee: f?.stripe_fee ?? null, application_fee: f?.application_fee ?? i.application_fee, net: f?.net ?? null, paid_at: i.paid_at });
  }
  return out;
}

/**
 * Puts the card fees on the job (dollars, ex GST: Stripe's fee less its 10% GST, plus Spannr's fee), so
 * profit and "what you can transfer out" take them out. Only once every payment's fee is known.
 */
export async function saveJobCardFees(businessId: string, jobId: string, payments?: Awaited<ReturnType<typeof jobPaymentFees>>) {
  const list = payments ?? await jobPaymentFees(businessId, jobId);
  if (!list.length || list.some((p) => p.net == null || p.stripe_fee == null)) return;
  const cents = list.reduce((s, p) => s + (p.amount - (p.net ?? p.amount)) - Math.round((p.stripe_fee ?? 0) / 11), 0);
  const fees = Math.round(cents) / 100;
  const { data: job } = await admin.from('jobs').select('data, updated_at').eq('business_id', businessId).eq('id', jobId).maybeSingle();
  if (!job) return;
  const d = job.data as Record<string, unknown>;
  if (d.cardFees === fees) return;
  await admin.from('jobs').update({ data: { ...d, cardFees: fees }, updated_at: Math.max(Number(job.updated_at) + 1, Date.now()) })
    .eq('business_id', businessId).eq('id', jobId);
}
