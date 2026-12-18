// Spannr ⇄ Stripe Connect: set up card payments for a business and create repair invoices.
// Called from the app with the signed-in user's token: { action, businessId, ... }.
import { admin, APP_FEE_RATE, referralCoupon, cardPaymentsStatus, cors, json, jobPaymentFees, saveJobCardFees, settleTerminalPayment, stripe, syncBranding } from '../_shared/stripe.ts';

type Ctx = { businessId: string; userEmail: string; isAdmin: boolean; origin: string };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: auth } = await admin.auth.getUser(token);
    const user = auth?.user;
    if (!user) return json({ error: 'Please sign in again.' }, 401);

    const body = await req.json();
    const businessId = String(body.businessId ?? '');
    const { data: member } = await admin
      .from('members').select('role').eq('business_id', businessId).eq('user_id', user.id).maybeSingle();
    if (!member) return json({ error: 'You are not a member of this business.' }, 403);
    const origin = /^https?:\/\/[\w.:-]+$/.test(req.headers.get('Origin') ?? '') ? req.headers.get('Origin')! : (Deno.env.get('SPANNR_APP_URL') ?? '');
    const ctx: Ctx = { businessId, userEmail: user.email ?? '', isAdmin: ['owner', 'admin'].includes(member.role), origin };

    switch (body.action) {
      case 'status':
        return json(await status(ctx));
      case 'onboard':
        if (!ctx.isAdmin) return json({ error: 'Only the owner or an admin can set up card payments.' }, 403);
        return json(await onboard(ctx));
      case 'onboard_link':
        if (!ctx.isAdmin) return json({ error: 'Only the owner or an admin can set up card payments.' }, 403);
        return json(await onboardLink(ctx));
      case 'create_invoice':
        return json(await createInvoice(ctx, String(body.jobId ?? '')));
      case 'terminal_location':
        return json({ locationId: await terminalLocation(ctx) });
      case 'terminal_token':
        return json(await terminalToken(ctx));
      case 'terminal_payment':
        return json(await terminalPayment(ctx, String(body.jobId ?? '')));
      case 'terminal_complete':
        return json(await terminalComplete(ctx, String(body.paymentIntentId ?? '')));
      case 'link_start':
        if (!ctx.isAdmin) return json({ error: 'Only the owner or an admin can connect a Stripe account.' }, 403);
        return json(await linkStart(ctx, user.id));
      case 'link_finish':
        if (!ctx.isAdmin) return json({ error: 'Only the owner or an admin can connect a Stripe account.' }, 403);
        return json(await linkFinish(ctx, String(body.code ?? ''), String(body.state ?? '')));
      case 'unlink':
        if (!ctx.isAdmin) return json({ error: 'Only the owner or an admin can disconnect Stripe.' }, 403);
        return json(await unlink(ctx));
      case 'payment_fees':
        return json(await paymentFees(ctx, String(body.jobId ?? '')));
      case 'payouts':
        if (!ctx.isAdmin) return json({ error: 'Only the owner or an admin can see payouts.' }, 403);
        return json(await payouts(ctx, String(body.before ?? '')));
      case 'subscribe':
        if (!ctx.isAdmin) return json({ error: 'Only the owner or an admin can change the plan.' }, 403);
        return json(await subscribe(ctx, String(body.plan ?? ''), String(body.interval ?? 'month'), String(body.promo ?? '')));
      case 'portal':
        if (!ctx.isAdmin) return json({ error: 'Only the owner or an admin can manage billing.' }, 403);
        return json(await portal(ctx));
      default:
        return json({ error: 'Unknown action' }, 400);
    }
  } catch (e) {
    const err = e as { message?: string; raw?: { message?: string } };
    console.error(e);
    return json({ error: err.raw?.message || err.message || 'Something went wrong' }, 400);
  }
});

async function getRow(businessId: string) {
  const { data } = await admin.from('stripe_accounts').select('*').eq('business_id', businessId).maybeSingle();
  if (!data) return null;
  // Card payments go to the business's own linked Stripe account when they connected one.
  return { ...data, pay_id: (data.linked_account_id || data.account_id) as string, linked: !!data.linked_account_id } as {
    account_id: string | null; linked_account_id: string | null; pay_id: string; linked: boolean; card_payments_status: string;
    gst_tax_rate_id: string | null; branding_hash: string | null; terminal_location_id?: string | null;
  };
}

async function settingsFor(businessId: string) {
  const { data } = await admin.from('settings').select('data').eq('business_id', businessId).eq('id', 'settings').maybeSingle();
  return (data?.data ?? {}) as Record<string, any>;
}

/** Is card payments set up? Refreshes the capability status from Stripe. */
async function status(ctx: Ctx) {
  const row = await getRow(ctx.businessId);
  if (!row || !row.pay_id) return { connected: false };
  const cardPayments = await cardPaymentsStatus(row.pay_id);
  if (cardPayments !== row.card_payments_status) {
    await admin.from('stripe_accounts')
      .update({ card_payments_status: cardPayments, updated_at: new Date().toISOString() })
      .eq('business_id', ctx.businessId);
  }
  if (cardPayments === 'active' && !row.linked) {
    try {
      await syncBranding(ctx.businessId, row.pay_id, row.branding_hash);
      await admin.from('stripe_accounts').update({ branding_error: null }).eq('business_id', ctx.businessId);
    } catch (e) {
      console.error('branding sync failed', e);
      await admin.from('stripe_accounts').update({ branding_error: String((e as Error)?.message ?? e).slice(0, 300) }).eq('business_id', ctx.businessId);
    }
  }
  return { connected: true, accountId: row.pay_id, linked: row.linked, cardPayments };
}

/** The business's Stripe account (created once): takes card payments and pays Spannr's subscription. */
async function ensureAccount(ctx: Ctx) {
  const existing = await getRow(ctx.businessId);
  if (existing?.account_id) return existing as typeof existing & { account_id: string };
  const s = await settingsFor(ctx.businessId);
  const name = String(s.businessName || 'My business');
  const account = await stripe.v2.core.accounts.create({
    display_name: name,
    contact_email: ctx.userEmail || undefined,
    dashboard: 'full',
    identity: { country: 'au' },
    configuration: {
      merchant: { capabilities: { card_payments: { requested: true } } },
      // Lets the business pay Spannr's subscription from the same account.
      customer: { capabilities: { automatic_indirect_tax: { requested: true } } },
    },
    defaults: {
      currency: 'aud',
      locales: ['en-AU'],
      responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' },
    },
    metadata: { spannr_business_id: ctx.businessId },
  } as any, { idempotencyKey: `spannr-account-${ctx.businessId}` });
  await admin.from('stripe_accounts').upsert({ business_id: ctx.businessId, account_id: account.id }, { onConflict: 'business_id' });
  return (await getRow(ctx.businessId))! as NonNullable<Awaited<ReturnType<typeof getRow>>> & { account_id: string };
}

/** Creates the business's connected account (once) and an Account Session for embedded components. */
async function onboard(ctx: Ctx) {
  if ((await getRow(ctx.businessId))?.linked) throw new Error('Card payments use your own Stripe account – manage it in your Stripe Dashboard.');
  const row = await ensureAccount(ctx);
  const session = await stripe.accountSessions.create({
    account: row.account_id,
    components: {
      account_onboarding: { enabled: true },
      notification_banner: { enabled: true },
      account_management: { enabled: true },
      payments: { enabled: true },
      payouts: { enabled: true },
    },
  });
  return { accountId: row.account_id, clientSecret: session.client_secret };
}

/**
 * Stripe-hosted sign-up (a page, not embedded) – for the iPhone app, whose web view can't open the pop-ups that
 * the embedded onboarding uses for some steps ("Add information"). Opened in the in-app browser.
 */
async function onboardLink(ctx: Ctx) {
  if ((await getRow(ctx.businessId))?.linked) throw new Error('Card payments use your own Stripe account – manage it in your Stripe Dashboard.');
  const row = await ensureAccount(ctx);
  const back = 'https://app.spannr.au/settings/payments';
  const link = await (stripe as any).v2.core.accountLinks.create({
    account: row.account_id,
    use_case: {
      type: 'account_onboarding',
      account_onboarding: { refresh_url: `${back}?refresh=1`, return_url: `${back}?done=1` },
    },
  });
  return { url: link.url as string };
}

const cents = (n: number) => Math.round(n * 100);

/** Creates (or returns) a Stripe invoice for a job on the business's connected account. */
async function createInvoice(ctx: Ctx, jobId: string) {
  const row = await getRow(ctx.businessId);
  if (!row) throw new Error('Set up card payments in Settings first.');
  const cardPayments = await cardPaymentsStatus(row.pay_id);
  if (cardPayments !== 'active') throw new Error('Card payments are not active yet – finish setting up in Settings → Card payments.');
  const opt = { stripeAccount: row.pay_id };
  try {
    if (!row.linked) await syncBranding(ctx.businessId, row.pay_id, row.branding_hash); // logo + colour on the Stripe invoice
  } catch (e) {
    console.error('branding sync failed', e);
  }

  const { data: jobRow } = await admin.from('jobs').select('data, deleted').eq('business_id', ctx.businessId).eq('id', jobId).maybeSingle();
  if (!jobRow || jobRow.deleted) throw new Error('Job not found – make sure it has synced (check the sync badge).');
  const job = jobRow.data as Record<string, any>;
  // Never ask a customer to pay for a job that's already been paid (e.g. cash or a card reader).
  if (job.status === 'paid') throw new Error('This job is already marked as paid, so no card invoice was sent.');
  const lines = (job.lineItems ?? []) as { description: string; qty: number; unitPrice: number }[];
  if (!lines.length) throw new Error('Add labour and parts to the job first.');
  if (!job.customerId) throw new Error('Add a customer to the job first.');
  const { data: custRow } = await admin.from('customers').select('data').eq('business_id', ctx.businessId).eq('id', job.customerId).maybeSingle();
  const cust = (custRow?.data ?? {}) as Record<string, any>;
  const s = await settingsFor(ctx.businessId);
  const gst = s.gstRegistered !== false;

  const subtotal = lines.reduce((sum, l) => sum + cents((Number(l.qty) || 0) * (Number(l.unitPrice) || 0)), 0);
  const total = gst ? Math.round(subtotal * 1.1) : subtotal;

  // Reuse an open invoice for the same amount; replace it if the job has changed.
  const { data: existing } = await admin.from('stripe_invoices').select('*')
    .eq('business_id', ctx.businessId).eq('job_id', jobId).order('created_at', { ascending: false });
  const open = (existing ?? []).find((i) => i.status === 'open');
  if (open && open.total === total) return { id: open.id, url: open.hosted_invoice_url, viewUrl: viewLink(open.view_token), number: open.number, total, reused: true };
  if (open) {
    await stripe.invoices.voidInvoice(open.id, {}, opt);
    await admin.from('stripe_invoices').update({ status: 'void', updated_at: new Date().toISOString() }).eq('id', open.id);
  }

  // GST tax rate on the connected account (created once).
  let taxRateId = row.gst_tax_rate_id;
  if (gst && !taxRateId) {
    const tr = await stripe.taxRates.create(
      { display_name: 'GST', percentage: 10, inclusive: false, country: 'AU', jurisdiction: 'AU', tax_type: 'gst' }, opt);
    taxRateId = tr.id;
    await admin.from('stripe_accounts').update({ gst_tax_rate_id: taxRateId }).eq('business_id', ctx.businessId);
  }

  // The mechanic's customer, on the mechanic's own Stripe account.
  const { data: map } = await admin.from('stripe_customers').select('stripe_customer_id')
    .eq('business_id', ctx.businessId).eq('spannr_customer_id', job.customerId).maybeSingle();
  const customerFields = {
    name: cust.name || undefined,
    email: cust.email || undefined,
    phone: cust.phone || undefined,
    metadata: { spannr_customer_id: job.customerId },
  };
  let customerId = map?.stripe_customer_id as string | undefined;
  if (customerId) await stripe.customers.update(customerId, customerFields, opt);
  else {
    customerId = (await stripe.customers.create(customerFields, opt)).id;
    await admin.from('stripe_customers').insert({ business_id: ctx.businessId, spannr_customer_id: job.customerId, stripe_customer_id: customerId });
  }

  const attempt = (existing ?? []).length;
  const number = `INV-${job.number}${attempt ? `-${attempt + 1}` : ''}`;
  const appFee = Math.round(total * APP_FEE_RATE);
  const invoice = await stripe.invoices.create({
    customer: customerId,
    number,
    collection_method: 'send_invoice',
    days_until_due: Number(s.paymentTermsDays) || 7,
    auto_advance: false,
    pending_invoice_items_behavior: 'exclude',
    default_tax_rates: gst && taxRateId ? [taxRateId] : [],
    application_fee_amount: appFee || undefined,
    description: [`Job #${job.number}`, job.title].filter(Boolean).join(' – '),
    footer: s.invoiceFooter || undefined,
    metadata: { spannr_job_id: jobId, spannr_business_id: ctx.businessId },
  }, opt);
  for (const l of lines) {
    const qty = Number(l.qty) || 0;
    await stripe.invoiceItems.create({
      customer: customerId,
      invoice: invoice.id,
      currency: 'aud',
      amount: cents(qty * (Number(l.unitPrice) || 0)),
      description: `${l.description || 'Item'}${qty !== 1 ? ` × ${qty}` : ''}`,
    }, opt);
  }
  const fin = await stripe.invoices.finalizeInvoice(invoice.id, {}, opt);
  // Not emailed by Stripe: the customer gets Spannr's invoice page (bank details first, full invoice, Pay by card),
  // sent by text or email from the job – one message, not two.

  await admin.from('stripe_invoices').insert({
    id: fin.id, business_id: ctx.businessId, job_id: jobId, account_id: row.pay_id,
    number: fin.number, status: fin.status, total: fin.total, hosted_invoice_url: fin.hosted_invoice_url,
    application_fee: appFee, last_event: 'created',
  });
  const { data: saved } = await admin.from('stripe_invoices').select('view_token').eq('id', fin.id).maybeSingle();
  return { id: fin.id, url: fin.hosted_invoice_url, viewUrl: viewLink(saved?.view_token), number: fin.number, total: fin.total, emailed: false };
}

/** The customer-facing invoice page (full invoice in the business's branding, with Pay now). */
const viewLink = (token?: string | null) => (token ? `https://app.spannr.au/i/${token}` : undefined);

const PLANS = ['solo', 'pro', 'team', 'business'];

/** Stripe Checkout for a Spannr subscription, billed to the business's own Stripe account. */
async function subscribe(ctx: Ctx, plan: string, interval: string, promo = '') {
  if (!PLANS.includes(plan)) throw new Error('Unknown plan.');
  const lookup = `spannr_${plan}_${interval === 'year' ? 'yearly' : 'monthly'}`;
  const { data: biz } = await admin.from('businesses').select('plan, plan_status').eq('id', ctx.businessId).maybeSingle();
  if (biz?.plan && ['active', 'trialing', 'past_due'].includes(biz.plan_status ?? '')) {
    // Already subscribed: plan changes happen in the billing portal (with proration).
    return portal(ctx);
  }
  const row = await ensureAccount(ctx);
  const price = (await stripe.prices.list({ lookup_keys: [lookup], active: true, limit: 1 })).data[0];
  if (!price) throw new Error('That plan is not available.');
  const gst = (await stripe.taxRates.list({ active: true, limit: 100 })).data.find((r) => r.metadata?.spannr === 'gst');
  // A promo code from a link (e.g. ?promo=BUSINESS3) is applied for them; otherwise they can type one at checkout.
  let discounts: { promotion_code: string }[] | undefined;
  const code = promo.trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
  if (code) {
    const found = (await stripe.promotionCodes.list({ code, active: true, limit: 1 })).data[0];
    if (!found) throw new Error(`The promo code ${code.toUpperCase()} isn't valid or has expired.`);
    discounts = [{ promotion_code: found.id }];
  }
  // Referrals: a referred business's first month is free; a referrer with earned months uses one here.
  let referral = '';
  if (!discounts) {
    const { data: rb } = await admin.from('businesses').select('referred_by, referral_discount_used, referral_credits').eq('id', ctx.businessId).maybeSingle();
    if (rb?.referred_by && !rb.referral_discount_used) referral = 'welcome';
    else if ((rb?.referral_credits ?? 0) > 0) referral = 'credit';
    if (referral) {
      const c = await referralCoupon(plan, referral === 'welcome' ? 'Referred by a mechanic – first month free' : 'Referral reward – 1 month free');
      discounts = [{ coupon: c.id } as any];
    }
  }
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    ...(discounts ? { discounts } : { allow_promotion_codes: true }),
    customer_account: row.account_id,
    managed_payments: { enabled: false }, // Spannr is the seller and charges its own GST
    line_items: [{ price: price.id, quantity: 1 }],
    subscription_data: {
      default_tax_rates: gst ? [gst.id] : [],
      metadata: { spannr_business_id: ctx.businessId, spannr_plan: plan, ...(referral ? { spannr_referral: referral } : {}) },
    },
    metadata: { spannr_business_id: ctx.businessId },
    success_url: `${ctx.origin}/settings/billing?done=1`,
    cancel_url: `${ctx.origin}/settings/billing`,
  } as any);
  return { url: session.url };
}

/** Stripe's billing portal: switch plan, update card, cancel, see invoices. */
async function portal(ctx: Ctx) {
  const row = await getRow(ctx.businessId);
  if (!row?.account_id) throw new Error('No subscription yet.');
  const cfg = (await stripe.billingPortal.configurations.list({ limit: 100 })).data.find((c) => c.metadata?.spannr === 'portal');
  const session = await stripe.billingPortal.sessions.create({
    customer_account: row.account_id,
    configuration: cfg?.id,
    return_url: `${ctx.origin}/settings/billing`,
  } as any);
  return { url: session.url };
}

// ---------- Tap to Pay (Stripe Terminal, on the business's own Stripe account) ----------

async function requireTapToPayPlan(ctx: Ctx) {
  const { data: plan } = await admin.rpc('business_plan', { bid: ctx.businessId });
  if (!['team', 'business', 'trial'].includes(String(plan))) throw new Error('Tap to Pay is on the Team plan and above.');
}

async function activeAccount(ctx: Ctx) {
  const row = await getRow(ctx.businessId);
  if (!row) throw new Error('Set up card payments in Settings first.');
  if ((await cardPaymentsStatus(row.pay_id)) !== 'active')
    throw new Error('Card payments are not active yet – finish setting up in Settings → Card payments.');
  return row;
}

const STATES = 'NSW|VIC|QLD|SA|WA|TAS|NT|ACT';

/** The business's address for its Terminal location: from Stripe, or the address in Spannr Settings. */
async function locationAddress(ctx: Ctx, accountId: string) {
  const acct = (await stripe.accounts.retrieve(accountId)) as any;
  const a = acct.company?.address ?? acct.individual?.address ?? acct.business_profile?.support_address;
  if (a?.line1 && a?.city && a?.postal_code) return { line1: a.line1, line2: a.line2 || undefined, city: a.city, state: a.state || undefined, postal_code: a.postal_code, country: 'AU' };
  const s = await settingsFor(ctx.businessId);
  const m = String(s.address ?? '').replace(/\s+/g, ' ').trim().match(new RegExp(`^(.+?),\\s*([^,]+?),?\\s+(${STATES})\\s+(\\d{4})(,?\\s*Australia)?$`, 'i'));
  if (!m) throw new Error('Add your full business address in Settings first (e.g. 12 Main St, Newcastle NSW 2300) – Tap to Pay needs it.');
  return { line1: m[1], city: m[2], state: m[3].toUpperCase(), postal_code: m[4], country: 'AU' };
}

/** The business's Terminal location (created once from its address). */
async function terminalLocation(ctx: Ctx) {
  const row = await activeAccount(ctx);
  if (row.terminal_location_id) return row.terminal_location_id;
  const s = await settingsFor(ctx.businessId);
  const loc = await stripe.terminal.locations.create({
    display_name: String(s.businessName || 'My business').slice(0, 100),
    address: await locationAddress(ctx, row.pay_id),
    metadata: { spannr_business_id: ctx.businessId },
  } as any, { stripeAccount: row.pay_id });
  await admin.from('stripe_accounts').update({ terminal_location_id: loc.id }).eq('business_id', ctx.businessId);
  return loc.id;
}

/** A one-time Terminal connection token for the business's Stripe account. */
async function terminalToken(ctx: Ctx) {
  const locationId = await terminalLocation(ctx);
  const row = await getRow(ctx.businessId);
  const token = await stripe.terminal.connectionTokens.create({ location: locationId }, { stripeAccount: row!.pay_id });
  return { secret: token.secret, locationId };
}

/** Job total in cents, same as the invoice: lines (+10% GST when registered). */
async function jobForPayment(ctx: Ctx, jobId: string) {
  const { data: jobRow } = await admin.from('jobs').select('data, deleted').eq('business_id', ctx.businessId).eq('id', jobId).maybeSingle();
  if (!jobRow || jobRow.deleted) throw new Error('Job not found – make sure it has synced (check the sync badge).');
  const job = jobRow.data as Record<string, any>;
  if (job.status === 'paid') throw new Error('This job is already marked as paid.');
  const lines = (job.lineItems ?? []) as { qty: number; unitPrice: number }[];
  if (!lines.length) throw new Error('Add labour and parts to the job first.');
  const s = await settingsFor(ctx.businessId);
  const subtotal = lines.reduce((sum, l) => sum + cents((Number(l.qty) || 0) * (Number(l.unitPrice) || 0)), 0);
  const total = s.gstRegistered !== false ? Math.round(subtotal * 1.1) : subtotal;
  if (total < 50) throw new Error('The job total must be at least $0.50.');
  return { job, total, businessName: String(s.businessName || '') };
}

/** Creates the in-person PaymentIntent for a job (Spannr's fee taken from it). */
async function terminalPayment(ctx: Ctx, jobId: string) {
  await requireTapToPayPlan(ctx);
  const row = await activeAccount(ctx);
  const opt = { stripeAccount: row.pay_id };
  const { job, total, businessName } = await jobForPayment(ctx, jobId);
  const appFee = Math.round(total * APP_FEE_RATE);
  const pi = await stripe.paymentIntents.create({
    amount: total,
    currency: 'aud',
    allowed_payment_method_types: ['card_present'],
    capture_method: 'automatic',
    application_fee_amount: appFee || undefined,
    description: [`Job #${job.number}`, job.title].filter(Boolean).join(' – '),
    statement_descriptor_suffix: businessName ? businessName.replace(/[^A-Za-z0-9 ]/g, '').slice(0, 22) || undefined : undefined,
    metadata: { spannr_job_id: jobId, spannr_business_id: ctx.businessId, spannr_job_number: String(job.number ?? '') },
  }, opt);
  await admin.from('stripe_terminal_payments').insert({
    id: pi.id, business_id: ctx.businessId, job_id: jobId, account_id: row.pay_id,
    amount: total, application_fee: appFee, status: pi.status,
  });
  return { clientSecret: pi.client_secret, id: pi.id, amount: total };
}

/** Called after the tap: checks the payment with Stripe and marks the job paid. */
async function terminalComplete(ctx: Ctx, paymentIntentId: string) {
  const { data: rec } = await admin.from('stripe_terminal_payments').select('*').eq('id', paymentIntentId).eq('business_id', ctx.businessId).maybeSingle();
  if (!rec) throw new Error('Payment not found.');
  return settleTerminalPayment(rec.account_id, paymentIntentId);
}

// ---------- Fee breakdown for a job's card payments ----------

/** Card payments on a job with their fees; also saves the fees onto the job so profit takes them out. */
async function paymentFees(ctx: Ctx, jobId: string) {
  const payments = await jobPaymentFees(ctx.businessId, jobId);
  try { await saveJobCardFees(ctx.businessId, jobId, payments); } catch (e) { console.error('save card fees', e); }
  return { payments };
}

// ---------- Payouts: what each Stripe deposit into the bank is made of (for MYOB / Xero) ----------

type PayoutItem = { type: string; amount: number; fee: number; net: number; jobId: string | null; jobNumber: string | null; customer: string | null; paidAt: string };
type Payout = { id: string; account: string; arrival: string; amount: number; status: string; items: PayoutItem[] };

/** The latest payouts (10 at a time, older with `before`), each with the jobs, fees and net amounts in it. */
async function payouts(ctx: Ctx, before: string) {
  const row = await getRow(ctx.businessId);
  if (!row) return { payouts: [], more: false };
  const acct = row.pay_id;
  const list = await stripe.payouts.list({ limit: 10, ...(before ? { starting_after: before } : {}) }, { stripeAccount: acct });
  const { data: taps } = await admin.from('stripe_terminal_payments').select('id, job_id').eq('business_id', ctx.businessId);
  const tapJob = new Map((taps ?? []).map((t) => [t.id as string, t.job_id as string]));
  const { data: invs } = await admin.from('stripe_invoices').select('id, job_id').eq('business_id', ctx.businessId);
  const invJob = new Map((invs ?? []).map((i) => [i.id as string, i.job_id as string]));

  const out: Payout[] = [];
  const jobIds = new Set<string>();
  for (const po of list.data) {
    const items: PayoutItem[] = [];
    // deno-lint-ignore no-explicit-any
    for await (const bt of stripe.balanceTransactions.list({ payout: po.id, limit: 100, expand: ['data.source'] } as any, { stripeAccount: acct }) as any) {
      if (bt.type === 'payout') continue;
      let jobId: string | null = null;
      const src = bt.source as any;
      const pi = typeof src?.payment_intent === 'string' ? src.payment_intent : src?.payment_intent?.id;
      if (pi) {
        jobId = tapJob.get(pi) ?? null;
        if (!jobId) {
          try {
            // deno-lint-ignore no-explicit-any
            const ip = await (stripe as any).invoicePayments.list({ payment: { type: 'payment_intent', payment_intent: pi }, limit: 1 }, { stripeAccount: acct });
            const inv = ip?.data?.[0]?.invoice;
            const invId = typeof inv === 'string' ? inv : inv?.id;
            if (invId) jobId = invJob.get(invId) ?? null;
          } catch (e) { console.error('invoice payment lookup', e); }
        }
      }
      if (jobId) jobIds.add(jobId);
      items.push({ type: bt.type, amount: bt.amount, fee: bt.fee, net: bt.net, jobId, jobNumber: null, customer: null, paidAt: new Date(bt.created * 1000).toISOString() });
    }
    out.push({ id: po.id, account: acct, arrival: new Date(po.arrival_date * 1000).toISOString(), amount: po.amount, status: po.status, items });
  }

  // Job numbers and customer names.
  if (jobIds.size) {
    const { data: jobs } = await admin.from('jobs').select('id, data').eq('business_id', ctx.businessId).in('id', [...jobIds]);
    const custIds = [...new Set((jobs ?? []).map((j) => (j.data as any)?.customerId).filter(Boolean))];
    const { data: custs } = custIds.length ? await admin.from('customers').select('id, data').eq('business_id', ctx.businessId).in('id', custIds) : { data: [] };
    const custName = new Map((custs ?? []).map((c) => [c.id as string, String((c.data as any)?.name ?? '')]));
    const jobInfo = new Map((jobs ?? []).map((j) => [j.id as string, { n: String((j.data as any)?.number ?? ''), c: custName.get((j.data as any)?.customerId) ?? '' }]));
    for (const po of out) for (const it of po.items) {
      const j = it.jobId ? jobInfo.get(it.jobId) : undefined;
      if (j) { it.jobNumber = j.n; it.customer = j.c; }
    }
  }
  return { payouts: out, more: list.has_more };
}

// ---------- Connect an existing Stripe account (Stripe Connect OAuth) ----------

const OAUTH_CLIENT_ID = (Deno.env.get('STRIPE_CONNECT_CLIENT_ID') ?? '').trim();
const oauthRedirect = () => `${Deno.env.get('SPANNR_APP_URL') ?? 'https://app.spannr.au'}/settings/payments`;

/** Anything cached against the old payments account no longer applies to the new one. */
async function resetPaymentsCache(businessId: string) {
  await admin.from('stripe_accounts').update({ gst_tax_rate_id: null, terminal_location_id: null, branding_hash: null, card_payments_status: 'pending' }).eq('business_id', businessId);
  await admin.from('stripe_customers').delete().eq('business_id', businessId);
}

async function linkStart(ctx: Ctx, userId: string) {
  if (!OAUTH_CLIENT_ID) throw new Error('Connecting an existing Stripe account isn\'t switched on yet.');
  const row = await getRow(ctx.businessId);
  if (row && !row.linked && row.account_id && (await cardPaymentsStatus(row.account_id)) === 'active')
    throw new Error('Card payments are already set up through Spannr.');
  const state = crypto.randomUUID() + crypto.randomUUID().replaceAll('-', '');
  await admin.from('stripe_oauth_states').delete().lt('created_at', new Date(Date.now() - 3600_000).toISOString());
  await admin.from('stripe_oauth_states').insert({ state, business_id: ctx.businessId, user_id: userId });
  const q = new URLSearchParams({ response_type: 'code', client_id: OAUTH_CLIENT_ID, scope: 'read_write', state, redirect_uri: oauthRedirect() });
  return { url: `https://connect.stripe.com/oauth/authorize?${q}` };
}

async function linkFinish(ctx: Ctx, code: string, state: string) {
  const { data: st } = await admin.from('stripe_oauth_states').select('*').eq('state', state).maybeSingle();
  await admin.from('stripe_oauth_states').delete().eq('state', state); // one use only
  if (!st) throw new Error('That Stripe connection was already used or has expired – tap "Connect your existing account" again.');
  if (st.business_id !== ctx.businessId) throw new Error('You started connecting Stripe for a different business – switch back to that business and try again.');
  if (Date.now() - new Date(st.created_at).getTime() > 3600_000) throw new Error('That Stripe link has expired – please try connecting again.');
  let token;
  try {
    token = await stripe.oauth.token({ grant_type: 'authorization_code', code });
  } catch (e) {
    console.error('oauth token failed', e);
    const m = String((e as Error)?.message ?? e);
    throw new Error(/already connected|already.*platform|controlled/i.test(m)
      ? 'That Stripe account was made by Spannr for this business, so it is already connected – use "Set up card payments" to finish it instead.'
      : `Stripe couldn't connect that account: ${m}`);
  }
  const acct = token.stripe_user_id;
  if (!acct) throw new Error('Stripe didn\'t return an account.');
  const { data: other } = await admin.from('stripe_accounts').select('business_id').or(`linked_account_id.eq.${acct},account_id.eq.${acct}`).neq('business_id', ctx.businessId).maybeSingle();
  if (other) throw new Error('That Stripe account is already connected to another business on Spannr.');
  await admin.from('stripe_accounts').upsert({ business_id: ctx.businessId, linked_account_id: acct, linked_at: new Date().toISOString() }, { onConflict: 'business_id' });
  await resetPaymentsCache(ctx.businessId);
  return status(ctx);
}

async function unlink(ctx: Ctx) {
  const row = await getRow(ctx.businessId);
  if (!row?.linked) return status(ctx);
  try {
    await stripe.oauth.deauthorize({ client_id: OAUTH_CLIENT_ID, stripe_user_id: row.linked_account_id! });
  } catch (e) {
    console.error('deauthorize failed (already disconnected?)', e);
  }
  await admin.from('stripe_accounts').update({ linked_account_id: null, linked_at: null }).eq('business_id', ctx.businessId);
  await resetPaymentsCache(ctx.businessId);
  return status(ctx);
}
