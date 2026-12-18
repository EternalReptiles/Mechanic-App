import { useState } from 'react';
import { db } from '../db';
import { jobProfit } from '../profit';
import type { Job, Settings, StockItem } from '../types';
import { money, totals } from '../utils';
import NumberInput from './NumberInput';

const dayKey = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayLabel = (key: string) => {
  const today = dayKey(new Date().toISOString());
  const yest = dayKey(new Date(Date.now() - 86400e3).toISOString());
  if (key === today) return 'Today';
  if (key === yest) return 'Yesterday';
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
};

interface Day { key: string; jobs: number; takings: number; gst: number; parts: number; fees: number; tax: number; take: number; missing: number }

/**
 * Reports (owner/admin): money paid in each day, less GST, parts and an income-tax set-aside –
 * what's safe to transfer out of the business account.
 */
export default function TakeHome({ jobs, stock, settings }: { jobs: Job[]; stock: Map<string, StockItem>; settings: Settings }) {
  const [showAll, setShowAll] = useState(false);
  const rate = settings.taxSetAside ?? 25;
  const setRate = (n: number) => void db.settings.update('settings', { taxSetAside: Math.max(0, Math.min(60, n)) });

  const since = Date.now() - 30 * 86400e3;
  const byDay = new Map<string, Day>();
  for (const j of jobs) {
    if (j.status !== 'paid' || !j.paidAt || new Date(j.paidAt).getTime() < since) continue;
    const t = totals(j.lineItems, settings.gstRegistered);
    const p = jobProfit(j, stock);
    const k = dayKey(j.paidAt);
    const d = byDay.get(k) ?? { key: k, jobs: 0, takings: 0, gst: 0, parts: 0, fees: 0, tax: 0, take: 0, missing: 0 };
    d.jobs += 1;
    d.takings += t.total;
    d.gst += t.gst;
    d.parts += p.partsCost;
    d.fees += p.cardFees;
    d.missing += p.recorded ? 0 : p.missing;
    byDay.set(k, d);
  }
  const days = [...byDay.values()].sort((a, b) => b.key.localeCompare(a.key)).map((d) => {
    const profit = d.takings - d.gst - d.parts - d.fees;
    const tax = Math.max(0, profit) * (rate / 100);
    return { ...d, tax, take: profit - tax };
  });
  const sum = (f: (d: Day) => number) => days.reduce((s, d) => s + f(d), 0);
  const week = days.filter((d) => new Date(d.key).getTime() > Date.now() - 7 * 86400e3);
  const shown = showAll ? days : days.slice(0, 7);

  return (
    <section className="card">
      <h2>What you can transfer out</h2>
      <p className="small muted" style={{ marginTop: 0 }}>
        Money paid in each day, less the GST you'll owe, what the parts cost you, card fees, and {rate}% of the profit put aside for income tax.
      </p>
      <label className="row small" style={{ gap: 8, marginBottom: 10 }}>
        Put aside for income tax
        <NumberInput className="unit-in" value={rate} onChange={setRate} style={{ width: 70 }} /> %
      </label>
      {!days.length ? (
        <p className="muted">No payments in the last 30 days.</p>
      ) : (
        <>
          <div className="stats">
            <div className="stat"><span className="stat-value">{money(days[0].key === dayKey(new Date().toISOString()) ? days[0].take : 0)}</span><span className="stat-label">Today</span></div>
            <div className="stat"><span className="stat-value">{money(week.reduce((s, d) => s + d.take, 0))}</span><span className="stat-label">Last 7 days</span></div>
            <div className="stat"><span className="stat-value">{money(sum((d) => d.take))}</span><span className="stat-label">Last 30 days</span></div>
          </div>
          <div className="take-days">
            {shown.map((d) => (
              <div key={d.key} className="take-day">
                <div className="row between">
                  <span><strong>{dayLabel(d.key)}</strong> <span className="muted small">· {d.jobs} job{d.jobs === 1 ? '' : 's'}</span></span>
                  <strong>{money(d.take)}</strong>
                </div>
                <div className="small muted">
                  Paid in {money(d.takings)} − GST {money(d.gst)} − parts {money(d.parts)}{d.fees > 0 ? ` − card fees ${money(d.fees)}` : ''} − tax {money(d.tax)}
                  {d.missing ? <span className="warn-text"> · some part costs missing</span> : null}
                </div>
              </div>
            ))}
          </div>
          {days.length > 7 && <button className="link small" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show fewer' : `Show all ${days.length} days`}</button>}
          {days.some((d) => d.missing) && (
            <p className="small muted">"Some part costs missing" means some parts on those days' jobs have no cost yet, so the amount you can take is overstated – scan the supplier invoice on the job.</p>
          )}
        </>
      )}
      <p className="small muted" style={{ marginBottom: 0 }}>
        A guide, not tax advice: it doesn't include your other costs (fuel, insurance, rent, wages), which lower the tax you'll owe. Ask your accountant what percentage to put aside.
      </p>
    </section>
  );
}
