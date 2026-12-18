import Ico from './Ico';
import { CircleDollarSign } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db } from '../db';
import { jobProfit } from '../profit';
import type { Job } from '../types';
import { money } from '../utils';
import { useSettings } from '../hooks';
import NumberInput from './NumberInput';

/** Billing tab (owners/admins only): what this job makes after parts, and quick entry of missing part costs. */
export default function JobProfit({ job, update }: { job: Job; update: (p: Partial<Job>) => void }) {
  const stock = useLiveQuery(() => db.stock.toArray(), []) ?? [];
  const [open, setOpen] = useState(false);
  const settings = useSettings();
  // Prices include GST: costs are typed and shown inc GST too (stored ex GST, so profit stays right).
  const inc = !!settings.pricesIncGst && settings.gstRegistered;
  const g = inc ? 1.1 : 1;
  const map = new Map(stock.map((s) => [s.id, s]));
  const p = jobProfit(job, map);
  if (!p.sales) return null;
  const parts = job.lineItems.filter((l) => l.type === 'part' && l.qty * l.unitPrice > 0);
  const costOf = (id: string) => {
    const l = job.lineItems.find((x) => x.id === id)!;
    return l.cost ?? (l.stockId ? map.get(l.stockId)?.cost : undefined);
  };
  const setCost = (id: string, n: number) =>
    update({ lineItems: job.lineItems.map((l) => (l.id === id ? { ...l, cost: n > 0 ? Math.round((n / g) * 10000) / 10000 : undefined } : l)) });
  const shown = (id: string) => { const c = costOf(id); return c === undefined ? undefined : Math.round(c * g * 100) / 100; };
  const gstDue = settings.gstRegistered ? Math.round(p.sales * 10) / 100 : 0;
  const rate = settings.taxSetAside ?? 25;
  const incomeTax = Math.round(Math.max(0, p.profit) * rate) / 100;
  const margin = p.sales ? Math.round((p.profit / p.sales) * 100) : 0;

  return (
    <div className="job-profit">
      <button type="button" className="link" style={{ padding: 0 }} onClick={() => setOpen((o) => !o)}>
        <Ico n={CircleDollarSign} />Profit {money(p.profit)} <span className="muted small">({margin}%) · tax {money(gstDue + incomeTax)}</span> {open ? '▾' : '▸'}
      </button>
      {open && (
        <table className="report-table small" style={{ margin: '6px 0' }}><tbody>
          <tr><td>Customer pays</td><td>{money(p.sales + gstDue)}</td></tr>
          {settings.gstRegistered && <tr><td>GST to pay the ATO</td><td>– {money(gstDue)}</td></tr>}
          <tr><td>Parts cost (ex GST)</td><td>– {money(p.partsCost)}</td></tr>
          {p.cardFees > 0 && <tr><td>Card fees (Stripe + Spannr)</td><td>– {money(p.cardFees)}</td></tr>}
          <tr><td>Profit before tax</td><td>{money(p.profit)}</td></tr>
          <tr><td>Income tax to put aside ({rate}%)</td><td>– {money(incomeTax)}</td></tr>
          <tr className="total"><td>Yours to keep</td><td>{money(p.profit - incomeTax)}</td></tr>
        </tbody></table>
      )}
      {open && p.recorded && (
        <div className="profit-rows">
          <span className="small muted">Parts cost from scanned supplier invoices:</span>
          {(job.partsCosts ?? []).map((c) => (
            <div key={c.id} className="profit-row">
              <span className="grow">{c.supplier || 'Supplier'}{c.invoiceNumber ? ` #${c.invoiceNumber}` : ''} <span className="muted small">· {new Date(c.at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}</span></span>
              <span>{money(c.total * g)}{inc ? ' inc GST' : ''}</span>
              <button type="button" className="icon-btn danger" aria-label="Remove" onClick={() => confirm('Remove this supplier invoice cost?') && update({ partsCosts: (job.partsCosts ?? []).filter((x) => x.id !== c.id) })}>✕</button>
            </div>
          ))}
        </div>
      )}
      {!p.recorded && p.missing > 0 && !open && <div className="small muted">{p.missing} part{p.missing === 1 ? ' has' : 's have'} no cost yet – tap to add.</div>}
      {open && !p.recorded && parts.length > 0 && (
        <div className="profit-rows">
          <span className="small muted">Scan the supplier invoice below and tap "Just record the cost" – or type what each part cost you ({inc ? 'inc' : 'ex'} GST, each) – only you see this:</span>
          {parts.map((l) => (
            <label key={l.id} className="profit-row">
              <span className="grow">{l.description || 'Part'} <span className="muted small">× {l.qty} · selling {money(l.unitPrice * g)}</span></span>
              <NumberInput className="unit-in" placeholder="Cost" value={shown(l.id)} onChange={(n) => setCost(l.id, n)} />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
