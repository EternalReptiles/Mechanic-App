import { ExternalLink, PackageCheck, ShoppingCart } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Job, PartsSupplier, Settings } from '../types';
import Ico from './Ico';

/** Your parts suppliers' online ordering (Repco Navigator Pro, Burson EzyParts…) – change them in Settings → Parts suppliers. */
export const DEFAULT_SUPPLIERS: PartsSupplier[] = [
  { id: 'repco', name: 'Navigator Pro', url: 'https://m.online.repcotrade.com.au/mp/login' },
  { id: 'burson', name: 'EzyParts', url: 'https://ezyparts.burson.com.au/burson/ezyparts/en/AUD/login' },
];
export const suppliersFor = (s: Settings): PartsSupplier[] => s.partsSuppliers ?? DEFAULT_SUPPLIERS;

/**
 * On a job (owner and technician): buttons that open your supplier's ordering site, and a note of what
 * was ordered – so whoever does the invoice knows which parts (and costs) to add.
 */
export default function PartsOrder({ job, settings, update, compact = false }: {
  job: Job; settings: Settings; update: (p: Partial<Job>) => void; compact?: boolean;
}) {
  const list = suppliersFor(settings).filter((s) => s.url.trim());
  return (
    <div className="parts-order">
      <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
        <span className="small muted"><Ico n={ShoppingCart} />Order parts:</span>
        {list.map((s) => (
          <a key={s.id} className={`btn${compact ? ' small' : ''}`} href={s.url} target="_blank" rel="noreferrer">
            {s.name} <ExternalLink className="ico" style={{ marginLeft: 4, marginRight: 0 }} aria-hidden="true" />
          </a>
        ))}
        {!list.length && <Link className="small" to="/settings/suppliers">Add your suppliers</Link>}
      </div>
      <label className="field" style={{ marginTop: 8 }}>
        <span>Parts ordered (for the invoice)</span>
        <textarea rows={2} value={job.partsOrdered ?? ''} placeholder="e.g. Repco – front pads DB1170, 2 rotors, ref 884213"
          onChange={(e) => update({ partsOrdered: e.target.value, partsOrderedAdded: false })} />
      </label>
    </div>
  );
}

/** Billing tab: a reminder that parts were ordered for this job and still need to go on the invoice. */
export function PartsToAdd({ job, update }: { job: Job; update: (p: Partial<Job>) => void }) {
  if (!job.partsOrdered?.trim() || job.partsOrderedAdded) return null;
  return (
    <div className="banner parts-to-add">
      <span><Ico n={PackageCheck} /><strong>Parts ordered for this job:</strong> {job.partsOrdered.trim()}<br />
        <small className="muted">Add them below – or scan the supplier's invoice to bring in the costs.</small></span>
      <button className="btn small" onClick={() => update({ partsOrderedAdded: true })}>Added ✓</button>
    </div>
  );
}
