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
  const margin = p.sales ? Math.round((p.profit / p.sales) * 100) : 0;

  return (
    <div className="job-profit">
      <button type="button" className="link" style={{ padding: 0 }} onClick={() => setOpen((o) => !o)}>
        <Ico n={CircleDollarSign} />Profit {money(p.profit)}{inc ? ' ex GST' : ''} <span className="muted small">({margin}% · parts cost {money(p.partsCost * g)}{inc ? ' inc GST' : ''})</span> {open ? '▾' : '▸'}
      </button>
      {open && (
        <div className="small" style={{ margin: '4px 0' }}>
          Sales {money(p.sales)} ex GST − parts {money(p.partsCost)} ex GST = <strong>{money(p.profit)} profit</strong>
          {settings.gstRegistered && <span className="muted"> (GST of {money(p.sales * 0.1)} isn't yours, so it's left out)</span>}
        </div>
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
