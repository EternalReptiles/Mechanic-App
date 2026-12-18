import { useState } from 'react';
import { Landmark } from 'lucide-react';
import Ico from '../components/Ico';
import { useCloud } from '../cloud/CloudProvider';
import { money } from '../utils';
import { stripeApi } from './api';

type Item = { type: string; amount: number; fee: number; net: number; jobId: string | null; jobNumber: string | null; customer: string | null; paidAt: string };
type Payout = { id: string; arrival: string; amount: number; status: string; items: Item[] };

const STATUS: Record<string, string> = { paid: 'In your bank', in_transit: 'On its way', pending: 'Pending', failed: 'Failed', canceled: 'Cancelled' };
const TYPE: Record<string, string> = { charge: 'Card payment', payment: 'Card payment', refund: 'Refund', payment_refund: 'Refund', adjustment: 'Adjustment', stripe_fee: 'Stripe fee', application_fee_refund: 'Fee refund' };
const day = (iso: string) => new Date(iso).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const c = (cents: number) => money(cents / 100);

/** Reports: each Stripe deposit into the bank, and the jobs and fees in it – to match the bank line in MYOB / Xero. */
export default function Payouts({ businessName }: { businessName: string }) {
  const { businessId } = useCloud();
  const [list, setList] = useState<Payout[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  async function load(before = '') {
    if (!navigator.onLine) return setErr("You're offline – payouts come from Stripe.");
    setBusy(true); setErr('');
    try {
      const r = await stripeApi<{ payouts: Payout[]; more: boolean }>('payouts', businessId, before ? { before } : {});
      setList((l) => [...(before ? l ?? [] : []), ...r.payouts]);
      setMore(r.more);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  function download() {
    if (!list?.length) return;
    const cell = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const rows = [['Deposit date', 'Deposit total', 'Status', 'Type', 'Job #', 'Customer', 'Paid on', 'Customer paid', 'Fees', 'Net']];
    for (const p of list) for (const it of p.items) {
      rows.push([day(p.arrival), (p.amount / 100).toFixed(2), STATUS[p.status] ?? p.status, TYPE[it.type] ?? it.type, it.jobNumber ?? '', it.customer ?? '',
        new Date(it.paidAt).toLocaleDateString('en-AU'), (it.amount / 100).toFixed(2), (it.fee / 100).toFixed(2), (it.net / 100).toFixed(2)]);
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `${businessName || 'Spannr'} Stripe deposits.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <section className="card">
      <h2><Ico n={Landmark} />Card payment deposits</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        Stripe pays card payments into your bank in batches, with the fees already taken off. Each deposit below shows the jobs in it,
        so you can match the bank line in MYOB in one go: the jobs' payments, less the fees (code them to bank fees).
      </p>
      {list === null ? (
        <button className="btn" disabled={busy} onClick={() => void load()}>{busy ? 'Loading…' : 'Show deposits'}</button>
      ) : !list.length ? (
        <p className="muted small">No deposits yet.</p>
      ) : (
        <>
          <div className="payouts">
            {list.map((p) => {
              const fees = p.items.reduce((s, i) => s + i.fee, 0);
              const isOpen = open === p.id;
              return (
                <div key={p.id} className="payout">
                  <button type="button" className="payout-head" onClick={() => setOpen(isOpen ? null : p.id)}>
                    <span><strong>{c(p.amount)}</strong> <span className="small muted">· {day(p.arrival)} · {STATUS[p.status] ?? p.status}</span></span>
                    <span className="small muted">{p.items.length} item{p.items.length === 1 ? '' : 's'} {isOpen ? '▾' : '▸'}</span>
                  </button>
                  {isOpen && (
                    <table className="report-table small"><tbody>
                      {p.items.map((it, k) => (
                        <tr key={k}>
                          <td>
                            {it.jobNumber ? <>Job #{it.jobNumber}{it.customer ? ` – ${it.customer}` : ''}</> : TYPE[it.type] ?? it.type}
                            <div className="muted">{new Date(it.paidAt).toLocaleDateString('en-AU')} · paid {c(it.amount)}{it.fee ? ` · fees ${c(it.fee)}` : ''}</div>
                          </td>
                          <td>{c(it.net)}</td>
                        </tr>
                      ))}
                      <tr className="total"><td>Deposit{fees ? ` (fees ${c(fees)})` : ''}</td><td>{c(p.amount)}</td></tr>
                    </tbody></table>
                  )}
                </div>
              );
            })}
          </div>
          <div className="row wrap" style={{ marginTop: 8 }}>
            {more && <button className="btn small" disabled={busy} onClick={() => void load(list[list.length - 1].id)}>{busy ? 'Loading…' : 'Older deposits'}</button>}
            <button className="btn small" onClick={download}>Download for MYOB (CSV)</button>
          </div>
        </>
      )}
      {err && <p className="error">{err}</p>}
    </section>
  );
}
