// Tap to Pay on iPhone / Android, through Stripe Terminal on the business's own Stripe account.
import { StripeTerminal, TerminalConnectTypes, TerminalEventsEnum } from '@capacitor-community/stripe-terminal';
import { registerPlugin } from '@capacitor/core';
import { isNative, platform } from '../native';
import { STRIPE_PUBLISHABLE_KEY, stripeApi } from './api';

/** Tap to Pay is only in the native app (a phone's NFC isn't available to web pages). */
export const tapToPayAvailable = isNative && !!STRIPE_PUBLISHABLE_KEY;

/** Apple's required wording on iPhone. */
export const TAP_TO_PAY_NAME = platform === 'ios' ? 'Tap to Pay on iPhone' : 'Tap to Pay';

/** Spannr's native helper (iOS): Apple's "How to Tap" guide and whether this iPhone supports Tap to Pay. */
const Education = registerPlugin<{
  status(): Promise<{ supported: boolean; education: boolean }>;
  showHowToTap(): Promise<{ shown: boolean }>;
}>('TapToPayEducation');

/** Shows Apple's "How to Tap" guide (iPhone, iOS 18+). Returns false where it isn't available; throws with the reason if it fails. */
export async function showHowToTap(opts: { quiet?: boolean } = {}): Promise<boolean> {
  if (platform !== 'ios') return false;
  try {
    return (await Education.showHowToTap()).shown;
  } catch (e) {
    console.error('How to Tap guide unavailable', e);
    if (opts.quiet) return false;
    const msg = String((e as Error)?.message ?? e);
    throw new Error(/not implemented|UNIMPLEMENTED|not available/i.test(msg)
      ? "This version of the Spannr app doesn't include Apple's How to Tap guide yet – update the app from the Mac."
      : `Apple's How to Tap guide couldn't open: ${msg}`);
  }
}

export async function deviceSupport(): Promise<{ supported: boolean; education: boolean; native: boolean }> {
  if (platform !== 'ios') return { supported: platform === 'android', education: false, native: false };
  try {
    return { ...(await Education.status()), native: true };
  } catch {
    // App build without Spannr's native helper: assume supported and let Stripe decide.
    return { supported: true, education: true, native: false };
  }
}

// Remembers (per phone and business) that Tap to Pay was set up here, so it can connect in the background.
const enabledKey = (businessId: string) => `spannr-ttp-enabled-${businessId}`;
export function isEnabledHere(businessId: string): boolean {
  try {
    return localStorage.getItem(enabledKey(businessId)) === '1';
  } catch {
    return false;
  }
}
function markEnabled(businessId: string) {
  try {
    localStorage.setItem(enabledKey(businessId), '1');
  } catch {
    /* private mode */
  }
}

let business = '';
let started: Promise<void> | null = null;
let connectedFor = '';

/** Apple's Tap to Pay configuration progress (0–1), or null when it isn't configuring. */
type ProgressFn = (p: number | null) => void;
const progressFns = new Set<ProgressFn>();
let lastProgress: number | null = null;
const emitProgress = (p: number | null) => {
  lastProgress = p;
  progressFns.forEach((f) => f(p));
};
export function onTapToPayProgress(fn: ProgressFn): () => void {
  progressFns.add(fn);
  fn(lastProgress);
  return () => progressFns.delete(fn);
}

/** Turns Stripe/Apple errors into plain English (incl. Apple's required "update iOS" message). */
export function friendlyTapError(e: unknown): string {
  const msg = String((e as Error)?.message ?? e ?? '');
  if (/osVersionNotSupported|os version|update.*ios|ios.*(too old|not supported)/i.test(msg))
    return 'Tap to Pay on iPhone needs a newer version of iOS. Update your iPhone in Settings → General → Software Update, then try again.';
  if (/background/i.test(msg)) return 'Tap to Pay stopped because Spannr was closed or another screen opened – nothing was charged. Keep Spannr open and try again.';
  if (isBusy(e)) return 'Tap to Pay was still getting ready – nothing was charged. Tap the button again.';
  if (/cancel/i.test(msg)) return 'Payment cancelled – nothing was charged.';
  if (/declin/i.test(msg)) return 'The card was declined – no money was taken. Ask the customer to try another card.';
  if (/timed? ?out/i.test(msg)) return 'The payment timed out – nothing was charged. Try again.';
  return msg || 'The payment did not go through.';
}

/** Starts Stripe Terminal once; it asks Spannr's server for a fresh one-time token whenever it needs one. */
function start(): Promise<void> {
  if (!started) {
    started = (async () => {
      await StripeTerminal.addListener(TerminalEventsEnum.RequestedConnectionToken, async () => {
        try {
          const { secret } = await stripeApi<{ secret: string }>('terminal_token', business);
          if (secret) await StripeTerminal.setConnectionToken({ token: secret });
        } catch (e) {
          console.error('Tap to Pay: could not get a connection token', e);
        }
      });
      await StripeTerminal.addListener(TerminalEventsEnum.StartInstallingUpdate, () => emitProgress(0));
      await StripeTerminal.addListener(TerminalEventsEnum.ReaderSoftwareUpdateProgress, ({ progress }) => emitProgress(progress));
      await StripeTerminal.addListener(TerminalEventsEnum.FinishInstallingUpdate, () => emitProgress(null));
      await StripeTerminal.initialize({ isTest: STRIPE_PUBLISHABLE_KEY.startsWith('pk_test') });
    })().catch((e) => {
      started = null;
      throw e;
    });
  }
  return started;
}

/** "Reader is busy": another Tap to Pay command (connecting, an earlier tap) hadn't finished yet. */
const isBusy = (e: unknown) => /busy|already in progress|another command|in progress/i.test(String((e as Error)?.message ?? e ?? ''));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let preparing: Promise<void> | null = null;
/**
 * Gets this phone ready to take payments for the business (first time: Apple's Tap to Pay terms appear).
 * The background warm-up and the pay button share one connection attempt, so they never run into each other
 * ("the reader is busy").
 */
export function prepareTapToPay(businessId: string, businessName: string): Promise<void> {
  if (!preparing) preparing = doPrepare(businessId, businessName).finally(() => { preparing = null; });
  return preparing;
}

async function doPrepare(businessId: string, businessName: string) {
  business = businessId;
  await start();
  // The phone can still be connected from before the app reloaded (e.g. after a live update), when
  // connectedFor has been forgotten: reuse that connection rather than connecting twice.
  const already = !!(await StripeTerminal.getConnectedReader().catch(() => ({ reader: null }))).reader;
  if (already && (connectedFor === businessId || !connectedFor)) { connectedFor = businessId; return; }
  if (already) await StripeTerminal.disconnectReader();
  const { locationId } = await stripeApi<{ locationId: string }>('terminal_location', businessId);
  const { readers } = await StripeTerminal.discoverReaders({ type: TerminalConnectTypes.TapToPay, locationId });
  if (!readers.length) throw new Error("This phone can't take Tap to Pay payments (it needs an iPhone XS or newer, or an Android phone with NFC).");
  try {
    await StripeTerminal.connectReader({
      reader: readers[0],
      merchantDisplayName: businessName || 'Spannr',
      autoReconnectOnUnexpectedDisconnect: true,
    });
  } catch (e) {
    if (!/already connected/i.test(String((e as Error)?.message ?? e))) throw e;
  }
  emitProgress(null);
  connectedFor = businessId;
}

/** Has this business's Stripe account accepted Apple's Tap to Pay terms on this Apple ID? (iOS only, never cached.) */
export async function isAccountLinked(businessId: string): Promise<boolean | null> {
  if (platform !== 'ios') return null;
  business = businessId;
  try {
    await start();
    return (await StripeTerminal.isTapToPayAccountLinked()).isLinked;
  } catch {
    return null;
  }
}

/**
 * Settings → Tap to Pay on iPhone → Enable: connects this phone (Apple shows its terms the first time),
 * then shows Apple's "How to Tap" guide.
 */
export async function enableTapToPay(businessId: string, businessName: string) {
  try {
    await prepareTapToPay(businessId, businessName);
  } catch (e) {
    if (!isBusy(e)) throw new Error(friendlyTapError(e));
    await wait(1500);
    await prepareTapToPay(businessId, businessName).catch((e2) => { throw new Error(friendlyTapError(e2)); });
  }
  markEnabled(businessId);
  await educate();
}

/** Merchant education right after Tap to Pay is enabled (Apple 4.1): Apple's How to Tap, or Spannr's own guide. */
export async function educate() {
  if (await showHowToTap({ quiet: true })) return;
  await showSpannrGuide();
}

/** Spannr's own "How to take a payment" screens – used when Apple's guide isn't available on this phone. */
export function showSpannrGuide(): Promise<void> {
  const steps: [string, string][] = [
    ['Get the amount ready', `Open the job's Billing tab and tap "${TAP_TO_PAY_NAME}". The amount to pay is shown on screen.`],
    ['Customer taps to pay', 'Hold your iPhone so the customer can tap their contactless card, iPhone or Apple Watch near the top of your iPhone, until the check mark appears.'],
    ['PIN if asked', 'For some cards the customer enters their PIN on your iPhone. Turn the screen towards them and let them enter it privately.'],
    ['Done', 'You\'ll see Approved or Declined straight away, and can text or email the customer a receipt.'],
  ];
  return new Promise((resolve) => {
    let i = 0;
    const wrap = document.createElement('div');
    wrap.className = 'ttp-intro';
    wrap.setAttribute('role', 'dialog');
    const draw = () => {
      const [title, text] = steps[i];
      wrap.innerHTML = `<div class="ttp-intro-inner"><div class="small muted">How to take a payment · ${i + 1} of ${steps.length}</div>`
        + `<h1></h1><p></p><button class="btn primary block big" data-next></button></div>`;
      wrap.querySelector('h1')!.textContent = title;
      wrap.querySelector('p')!.textContent = text;
      const btn = wrap.querySelector('[data-next]') as HTMLButtonElement;
      btn.textContent = i < steps.length - 1 ? 'Next' : 'Got it';
      btn.onclick = () => {
        if (i < steps.length - 1) { i++; draw(); } else { wrap.remove(); resolve(); }
      };
    };
    draw();
    document.body.appendChild(wrap);
  });
}

/** Connects quietly in the background (app start / back to the app) so the first tap is instant. */
export async function warmTapToPay(businessId: string, businessName: string) {
  if (!tapToPayAvailable || !navigator.onLine) return;
  // Apple 1.6: whether the terms are accepted comes from Apple each time, not from a saved flag.
  const linked = await isAccountLinked(businessId);
  if (linked === false || (linked === null && !isEnabledHere(businessId))) return;
  try {
    await prepareTapToPay(businessId, businessName);
  } catch (e) {
    console.warn('Tap to Pay warm-up skipped', e);
  }
}

export type TapResult = { status: string; amount?: number; receiptUrl?: string | null; paidAt?: string | null };

export type TapPhase = 'preparing' | 'tapping' | 'processing';

/**
 * Takes the job's total by tap: card, phone or watch. If Tap to Pay isn't set up on this phone yet, this first
 * runs setup (Apple's terms, then How to Tap). Reports each phase so the screen can show what's happening.
 */
export async function tapToPayForJob(businessId: string, businessName: string, jobId: string, onPhase: (p: TapPhase) => void = () => {}): Promise<TapResult> {
  onPhase('preparing');
  const firstTime = (await isAccountLinked(businessId)) === false || !isEnabledHere(businessId);
  try {
    await prepareTapToPay(businessId, businessName);
  } catch (e) {
    if (!isBusy(e)) throw new Error(friendlyTapError(e));
    await wait(1500);
    await prepareTapToPay(businessId, businessName).catch((e2) => { throw new Error(friendlyTapError(e2)); });
  }
  markEnabled(businessId);
  if (firstTime) await educate();
  const pi = await stripeApi<{ clientSecret: string; id: string; amount: number }>('terminal_payment', businessId, { jobId });
  try {
    onPhase('tapping');
    try {
      await StripeTerminal.collectPaymentMethod({ paymentIntent: pi.clientSecret });
    } catch (e) {
      if (!isBusy(e)) throw e;
      // Something was still running (an earlier tap that wasn't cleared, or the connection finishing): clear it and go again.
      onPhase('preparing');
      await cancelTap();
      await wait(1500);
      await prepareTapToPay(businessId, businessName);
      onPhase('tapping');
      await StripeTerminal.collectPaymentMethod({ paymentIntent: pi.clientSecret });
    }
    onPhase('processing');
    await StripeTerminal.confirmPaymentIntent();
  } catch (e) {
    throw new Error(friendlyTapError(e));
  }
  // Stripe is the record of truth: the server checks the payment, marks the job paid and sends the receipt.
  return stripeApi<TapResult>('terminal_complete', businessId, { paymentIntentId: pi.id });
}

export async function cancelTap() {
  try {
    await StripeTerminal.cancelCollectPaymentMethod();
  } catch {
    /* nothing in progress */
  }
}
