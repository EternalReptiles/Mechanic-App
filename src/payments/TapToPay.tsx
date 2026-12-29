import { useEffect, useState } from 'react';
import { useCloud } from '../cloud/CloudProvider';
import Upgrade from '../components/Upgrade';
import { sendFromSpannr } from '../components/SendMessage';
import { useSettings } from '../hooks';
import type { Customer, Job } from '../types';
import { money, totals } from '../utils';
import ContactlessIcon from './ContactlessIcon';
import { cancelTap, isAccountLinked, isEnabledHere, onTapToPayProgress, TAP_TO_PAY_NAME, tapToPayAvailable, tapToPayForJob, type TapPhase } from './terminal';

type Outcome = { kind: 'approved' | 'declined' | 'timedout' | 'cancelled'; text: string; amount: number; receiptUrl?: string | null };

/** Apple's configuration progress while Tap to Pay on iPhone gets ready (required by Apple's review). */
export function TapToPayProgress() {
  const [p, setP] = useState<number | null>(null);
  useEffect(() => onTapToPayProgress(setP), []);
  if (p === null) return null;
  return (
    <div className="ttp-progress" role="progressbar" aria-valuenow={Math.round(p * 100)} aria-valuemin={0} aria-valuemax={100}>
      <div className="small">Configuring {TAP_TO_PAY_NAME}… {Math.round(p * 100)}%</div>
      <div className="bar"><span style={{ width: `${Math.max(4, p * 100)}%` }} /></div>
      <div className="small muted">{TAP_TO_PAY_NAME} isn't ready yet – this only takes a moment.</div>
    </div>
  );
}

/**
 * The checkout button: always shown (Apple 5.3) at the top of the job's Billing tab (5.2). The first press on a
 * phone runs setup (Apple's terms + How to Tap), then the payment.
 */
export default function TapToPay({ job, customer, businessName, onPaid }: {
  job: Job; customer?: Customer; businessName: string; onPaid: (paidAt: string) => void;
}) {
  const { businessId, can, isAdmin } = useCloud();
  const settings = useSettings();
  const [phase, setPhase] = useState<TapPhase | null>(null);
  // Leaving the screen while it's waiting for a tap: stop waiting, so the next tap doesn't find the reader busy.
  useEffect(() => () => { void cancelTap(); }, []);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [receipt, setReceipt] = useState('');
  // Apple 1.6: ask Apple (via Stripe) whether this merchant has accepted the Tap to Pay terms.
  const [linked, setLinked] = useState<boolean | null>(null);
  useEffect(() => { if (tapToPayAvailable) void isAccountLinked(businessId).then(setLinked); }, [businessId, phase]);
  if (!tapToPayAvailable) return null;
  if (!can('tapToPay')) return <Upgrade feature="tapToPay" what={TAP_TO_PAY_NAME} />;
  const total = totals(job.lineItems, settings.gstRegistered).total;
  const cents = Math.round(total * 100);

  async function tap() {
    setOutcome(null);
    setReceipt('');
    if (!isAdmin) return setOutcome({ kind: 'cancelled', amount: cents, text: `Ask the business owner or an admin to turn on ${TAP_TO_PAY_NAME} first.` });
    if (!navigator.onLine) return setOutcome({ kind: 'cancelled', amount: cents, text: "You're offline. Tap to Pay needs signal." });
    try {
      const r = await tapToPayForJob(businessId, businessName, job.id, setPhase);
      if (r.status !== 'succeeded') throw new Error('The card was declined – no money was taken.');
      setOutcome({ kind: 'approved', amount: r.amount ?? cents, receiptUrl: r.receiptUrl, text: `${money((r.amount ?? cents) / 100)} paid by card.` });
      onPaid(r.paidAt ?? new Date().toISOString());
    } catch (e) {
      const text = (e as Error).message;
      // Only a real card decline says "Declined"; anything else (connection, setup) is "Not charged".
      setOutcome({ kind: /declin/i.test(text) ? 'declined' : /timed? ?out/i.test(text) ? 'timedout' : 'cancelled', amount: cents, text });
    } finally {
      setPhase(null);
    }
  }

  // Apple 5.8: a digital receipt can be sent whatever the outcome (approved, declined or timed out).
  async function sendReceipt(channel: 'sms' | 'email') {
    if (!customer || !outcome) return;
    try {
      const amt = money(outcome.amount / 100);
      const body = outcome.kind === 'approved'
        ? `Receipt from ${businessName || 'us'}: ${amt} paid by card for job #${job.number}. Thank you!${outcome.receiptUrl ? ` ${outcome.receiptUrl}` : ''}`
        : `Your card payment of ${amt} to ${businessName || 'us'} for job #${job.number} ${outcome.kind === 'timedout' ? 'timed out' : 'was declined'}. No money was taken.`;
      await sendFromSpannr(businessId, customer.id, job.id, channel, `${outcome.kind === 'approved' ? 'Receipt' : 'Payment not completed'} – ${businessName}`, body);
      setReceipt(`✓ Receipt sent by ${channel === 'sms' ? 'text' : 'email'}.`);
    } catch (e) {
      setReceipt((e as Error).message);
    }
  }
  const receiptButtons = customer && (customer.phone || customer.email) && outcome && outcome.kind !== 'cancelled' && (
    <div className="row wrap" style={{ marginTop: 8 }}>
      {customer.phone && <button className="btn small" onClick={() => void sendReceipt('sms')}>Text receipt</button>}
      {customer.email && <button className="btn small" onClick={() => void sendReceipt('email')}>Email receipt</button>}
    </div>
  );

  if (outcome?.kind === 'approved')
    return (
      <section className="card tap-to-pay ttp-result approved">
        <div className="ttp-outcome ok">✓</div>
        <strong className="ttp-outcome-title">Approved</strong>
        <p style={{ margin: '4px 0' }}>{outcome.text}</p>
        {receiptButtons}
        {receipt && <p className="small">{receipt}</p>}
      </section>
    );

  return (
    <section className="card tap-to-pay">
      {phase === 'preparing' ? (
        <div className="ttp-status">
          <div className="spinner" aria-hidden="true" />
          <strong>Preparing {TAP_TO_PAY_NAME}…</strong>
          <TapToPayProgress />
        </div>
      ) : phase === 'processing' ? (
        <div className="ttp-status">
          <div className="spinner" aria-hidden="true" />
          <strong>Processing payment…</strong>
          <span className="small muted">Don't close Spannr until this finishes.</span>
        </div>
      ) : phase === 'tapping' ? (
        <div className="ttp-status">
          <strong>Ready – ask the customer to tap their card, phone or watch</strong>
          <button className="btn ghost block" onClick={() => void cancelTap()}>Cancel</button>
        </div>
      ) : (
        <button className="btn primary block big ttp-button" disabled={!job.lineItems.length || total <= 0} onClick={tap}>
          <ContactlessIcon size={22} />
          <span style={{ marginLeft: 8 }}>{(linked ?? isEnabledHere(businessId)) ? `${TAP_TO_PAY_NAME} · ${money(total)}` : `Set up ${TAP_TO_PAY_NAME} & take ${money(total)}`}</span>
        </button>
      )}

      {outcome && (
        <div className={`ttp-result ${outcome.kind}`}>
          <div className={`ttp-outcome ${outcome.kind === 'cancelled' ? 'muted' : 'bad'}`}>{outcome.kind === 'timedout' ? '⏱' : '✕'}</div>
          <strong className="ttp-outcome-title">{outcome.kind === 'declined' ? 'Declined' : outcome.kind === 'timedout' ? 'Timed out' : 'Not charged'}</strong>
          <p className="small" style={{ margin: '4px 0 6px' }}>{outcome.text}</p>
          {receiptButtons}
          {outcome.kind !== 'cancelled' && (
            <p className="small muted" style={{ marginBottom: 0 }}>If the card can't be read, send the customer a pay link instead (below).</p>
          )}
          {receipt && <p className="small">{receipt}</p>}
        </div>
      )}
      {!phase && !outcome && <p className="muted small" style={{ margin: '8px 0 0' }}>Customers tap their contactless card, iPhone, Apple Watch or other digital wallet on this iPhone.</p>}
    </section>
  );
}
