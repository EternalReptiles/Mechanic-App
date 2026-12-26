import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { supabase } from '../cloud/supabase';

type Inv = {
  business: { name: string; phone: string | null; email: string | null; logo: string | null; brandColor: string | null; address: string | null; abn: string | null;
    bsb: string | null; accountNumber: string | null; accountName: string | null; bankName: string | null; preferBank: boolean };
  customer: { name: string | null; address: string | null };
  vehicle: { rego: string | null; make: string | null; model: string | null; year: string | null } | null;
  odometer: string | null; jobNumber: number; title: string | null; poNumber: string | null; workNotes: string | null;
  invoiceNumber: string | null; issued: string; dueDays: number; portalPath?: string | null;
  lines: { description: string; qty: number; unitPrice: number; amount: number }[];
  gst: boolean; subtotal: number; gstAmount: number; total: number;
  paid: boolean; paidAt: string | null; payUrl: string | null;
};

const money = (n: number) => Number(n).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
const day = (iso: string) => new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });

/** The customer's invoice (app.spannr.au/i/<token>): the whole invoice in the business's branding, with Pay now. */
export default function PublicInvoice() {
  const { token = '' } = useParams();
  const [inv, setInv] = useState<Inv | null | undefined>(undefined);
  useEffect(() => {
    void supabase.rpc('public_invoice', { p_token: token }).then(({ data }) => setInv((data as Inv) ?? null));
  }, [token]);
  useEffect(() => { if (inv) document.title = `Invoice ${inv.invoiceNumber ?? `#${inv.jobNumber}`} – ${inv.business.name}`; }, [inv]);

  if (inv === undefined) return <div className="portal"><p className="muted" style={{ textAlign: 'center', marginTop: 80 }}>Loading…</p></div>;
  if (inv === null) return <div className="portal"><div className="portal-card"><h2>Invoice not found</h2><p className="muted">This link has expired or the invoice was replaced. Ask for a new link.</p></div></div>;

  const b = inv.business;
  const color = b.brandColor && /^#[0-9a-f]{6}$/i.test(b.brandColor) ? b.brandColor : '#f59e0b';
  const due = new Date(new Date(inv.issued).getTime() + inv.dueDays * 86400000);
  const bank = !!(b.bsb && b.accountNumber);
  const car = inv.vehicle ? [inv.vehicle.rego, [inv.vehicle.year, inv.vehicle.make, inv.vehicle.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ') : '';

  return (
    <div className="portal inv-page" style={{ ['--brand' as string]: color }}>
      <header className="portal-head">
        {b.logo ? <img src={b.logo} alt={b.name} className="portal-logo" /> : <strong className="portal-name">{b.name}</strong>}
        <div className="small" style={{ textAlign: 'right' }}>
          {b.phone && <div>{b.phone}</div>}
          {b.abn && <div className="muted">ABN {b.abn}</div>}
        </div>
      </header>

      <section className="portal-card inv-summary">
        <div className="muted small">{inv.paid ? 'Paid' : 'Amount due'}</div>
        <div className="inv-total">{money(inv.total)}</div>
        {inv.paid
          ? <p className="inv-paid">✓ Paid{inv.paidAt ? ` ${day(inv.paidAt)}` : ''} – thank you!</p>
          : <p className="muted small" style={{ margin: '2px 0 12px' }}>Due {day(due.toISOString())}</p>}
        {!inv.paid && (bank && b.preferBank ? (
          <>
            <BankBox inv={inv} />
            {inv.payUrl && <a className="portal-btn inv-pay" href={inv.payUrl}>Or pay by card, Apple Pay or Google Pay</a>}
          </>
        ) : (
          <>
            {inv.payUrl && <a className="portal-btn primary inv-pay" href={inv.payUrl}>Pay now – card, Apple Pay or Google Pay</a>}
            {bank && <p className="small muted" style={{ marginBottom: 0 }}>Or bank transfer: {b.accountName || b.name} · BSB {b.bsb} · Account {b.accountNumber} · Reference {inv.invoiceNumber ?? inv.jobNumber}</p>}
          </>
        ))}
      </section>

      <section className="portal-card">
        <div className="inv-meta">
          <div><span className="muted small">Tax invoice</span><strong>{inv.invoiceNumber ?? `#${inv.jobNumber}`}</strong></div>
          <div><span className="muted small">Date</span><strong>{day(inv.issued)}</strong></div>
          {inv.poNumber && <div><span className="muted small">PO</span><strong>{inv.poNumber}</strong></div>}
        </div>
        <div className="inv-meta">
          <div><span className="muted small">Bill to</span><strong>{inv.customer.name}</strong>{inv.customer.address && <small className="muted">{inv.customer.address}</small>}</div>
          {car && <div><span className="muted small">Vehicle</span><strong>{car}</strong>{inv.odometer && <small className="muted">{Number(inv.odometer).toLocaleString('en-AU')} km</small>}</div>}
        </div>

        <table className="inv-lines">
          <thead><tr><th>Description</th><th>Qty</th><th>Price</th><th>Amount</th></tr></thead>
          <tbody>
            {inv.lines.map((l, k) => (
              <tr key={k}><td>{l.description}</td><td>{Number(l.qty)}</td><td>{money(l.unitPrice)}</td><td>{money(l.amount)}</td></tr>
            ))}
          </tbody>
        </table>
        <div className="inv-totals">
          <div><span>Subtotal{inv.gst ? ' (ex GST)' : ''}</span><span>{money(inv.subtotal)}</span></div>
          {inv.gst && <div><span>GST (10%)</span><span>{money(inv.gstAmount)}</span></div>}
          <div className="grand"><span>Total</span><span>{money(inv.total)}</span></div>
        </div>
        {inv.workNotes && <><h3 style={{ marginBottom: 4 }}>Work carried out</h3><p className="small pre" style={{ marginTop: 0 }}>{inv.workNotes}</p></>}
      </section>

      {inv.portalPath?.startsWith('/my/') && (
        <a className="portal-btn inv-portal" href={inv.portalPath}>See all your cars, service history and invoices</a>
      )}

      <footer className="portal-foot">
        <div>{b.name}{b.abn ? ` · ABN ${b.abn}` : ''}</div>
        {b.address && <div>{b.address}</div>}
        {b.email && <div><a href={`mailto:${b.email}`}>{b.email}</a></div>}
        <div className="portal-powered">Powered by <a href="https://spannr.au">Spannr</a></div>
      </footer>
    </div>
  );
}

/** Bank transfer details, big and copyable (when the business prefers bank transfer). */
function BankBox({ inv }: { inv: Inv }) {
  const b = inv.business;
  const ref = inv.invoiceNumber ?? String(inv.jobNumber);
  const row = (label: string, value: string) => (
    <div className="bank-row">
      <span className="muted small">{label}</span>
      <strong>{value}</strong>
      <button type="button" className="link small" onClick={() => void navigator.clipboard?.writeText(value.replace(/\s/g, label === 'Account name' ? ' ' : '')).then(() => alert(`${label} copied`))}>Copy</button>
    </div>
  );
  return (
    <div className="bank-box">
      <strong className="bank-title">Pay by bank transfer</strong>
      {row('Account name', b.accountName || b.name)}
      {b.bankName ? <div className="bank-row"><span className="muted small">Bank</span><strong>{b.bankName}</strong><span /></div> : null}
      {row('BSB', b.bsb!)}
      {row('Account', b.accountNumber!)}
      {row('Reference', ref)}
    </div>
  );
}
