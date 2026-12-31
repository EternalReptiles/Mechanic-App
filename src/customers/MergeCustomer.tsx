import { useLiveQuery } from 'dexie-react-hooks';
import { Merge } from 'lucide-react';
import { useState } from 'react';
import { useCloud } from '../cloud/CloudProvider';
import Ico from '../components/Ico';
import { db } from '../db';
import type { Customer } from '../types';
import { likelySame, mergeCustomers } from './merge';

/** Customer page: pick another customer and merge them into this one. Suggests likely duplicates first. */
export default function MergeCustomer({ customer, onMerged }: { customer: Customer; onMerged: (c: Customer) => void }) {
  const { businessId } = useCloud();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const all = useLiveQuery(() => (open ? db.customers.toArray() : []), [open]) ?? [];
  const counts = useLiveQuery(async () => {
    if (!open) return new Map<string, string>();
    const [jobs, cars] = await Promise.all([db.jobs.toArray(), db.vehicles.toArray()]);
    const m = new Map<string, string>();
    for (const c of all) {
      const j = jobs.filter((x) => x.customerId === c.id).length;
      const v = cars.filter((x) => x.customerId === c.id);
      m.set(c.id, [v.length && v.map((x) => x.rego || x.make).filter(Boolean).join(', '), `${j} job${j === 1 ? '' : 's'}`].filter(Boolean).join(' · '));
    }
    return m;
  }, [open, all.length]) ?? new Map<string, string>();

  const suggested = likelySame(customer, all);
  const term = q.trim().toLowerCase();
  const found = term
    ? all.filter((o) => o.id !== customer.id && !suggested.includes(o) &&
        [o.name, o.phone, o.email].some((s) => s.toLowerCase().includes(term))).slice(0, 15)
    : [];

  async function merge(o: Customer) {
    if (!confirm(`Merge ${o.name || 'this customer'} into ${customer.name || 'this customer'}?\n\n` +
      `Their cars, jobs, invoices and texts move here, any details missing here are copied over, ` +
      `and ${o.name || 'the other customer'} is removed. This can't be undone.`)) return;
    setBusy(true);
    setMsg('');
    try {
      onMerged(await mergeCustomers(businessId, customer, o.id));
      setMsg(`✓ Merged ${o.name || 'the other customer'} into this customer.`);
      setOpen(false);
      setQ('');
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const row = (o: Customer) => (
    <button key={o.id} className="card as-button merge-row" disabled={busy} onClick={() => void merge(o)}>
      <strong>{o.name || 'No name'}</strong>
      <div className="small muted">{[o.phone, o.email, counts.get(o.id)].filter(Boolean).join(' · ')}</div>
    </button>
  );

  return (
    <div className="merge-customer">
      {!open ? (
        <button className="btn ghost block" onClick={() => setOpen(true)}><Ico n={Merge} />Merge with another customer</button>
      ) : (
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Merge another customer into {customer.name || 'this one'}</h3>
          <p className="small muted">For when the same person was added twice. Everything of theirs moves here.</p>
          {suggested.length > 0 && (
            <>
              <p className="small"><strong>Looks like the same person</strong> (same mobile, email or name):</p>
              {suggested.map(row)}
            </>
          )}
          <input placeholder="Search by name, mobile or email" value={q} onChange={(e) => setQ(e.target.value)} />
          {found.map(row)}
          {term && !found.length && <p className="small muted">No other customers match.</p>}
          <button className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
        </section>
      )}
      {msg && <p className={msg.startsWith('✓') ? 'paid-note' : 'error'}>{msg}</p>}
    </div>
  );
}
