import { useEffect, useState } from 'react';
import { Field, PageHeader } from '../components/ui';
import { DEFAULT_SUPPLIERS, suppliersFor } from '../components/PartsOrder';
import { db, getSettings } from '../db';
import { useAutosave } from '../hooks';
import type { PartsSupplier, Settings } from '../types';
import { uid } from '../utils';

/** Settings → Parts suppliers: the ordering sites the "Order parts" buttons on each job open. */
export default function PartsSuppliers() {
  const [s, setS] = useState<Settings | null>(null);
  useEffect(() => { void getSettings().then(setS); }, []);
  const saved = useAutosave(s, (x) => db.settings.put(x));
  if (!s) return null;
  const list = suppliersFor(s);
  const save = (l: PartsSupplier[]) => setS({ ...s, partsSuppliers: l });
  const set = (id: string, p: Partial<PartsSupplier>) => save(list.map((x) => (x.id === id ? { ...x, ...p } : x)));

  return (
    <>
      <PageHeader back title="Parts suppliers" actions={<span className="muted small">{saved ? 'Saved ✓' : 'Saving…'}</span>} />
      <p className="small muted">
        Each job (and the technician app) gets an <strong>Order parts</strong> button for these. It opens the supplier's site so you can look up
        and order the part, then note what you ordered on the job – whoever does the invoice adds it later. Tip: log in to the site on your
        phone once and tick "remember me", so the button takes you straight in.
      </p>
      {list.map((x) => (
        <section key={x.id} className="card grid">
          <Field label="Name" wide><input value={x.name} onChange={(e) => set(x.id, { name: e.target.value })} /></Field>
          <Field label="Web address" wide>
            <input type="url" inputMode="url" value={x.url} placeholder="https://…" onChange={(e) => set(x.id, { url: e.target.value.trim() })} />
          </Field>
          <div className="wide row">
            {x.url && <a className="btn small" href={x.url} target="_blank" rel="noreferrer">Test link</a>}
            <span className="grow" />
            <button className="btn ghost danger small" onClick={() => save(list.filter((y) => y.id !== x.id))}>Remove</button>
          </div>
        </section>
      ))}
      <div className="row wrap">
        <button className="btn" onClick={() => save([...list, { id: uid(), name: 'Supplier', url: '' }])}>+ Add a supplier</button>
        {!s.partsSuppliers && null}
        {s.partsSuppliers && <button className="btn ghost small" onClick={() => save(DEFAULT_SUPPLIERS)}>Reset to Repco &amp; Burson</button>}
      </div>
      <p className="small muted">If a link doesn't open your login page, log in on the supplier's site, copy the address from the browser and paste it here.</p>
    </>
  );
}
