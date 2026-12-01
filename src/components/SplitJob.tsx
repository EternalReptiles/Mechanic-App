import { Split } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createJob } from '../db';
import type { Job } from '../types';
import { money } from '../utils';
import Ico from './Ico';

/**
 * Billing tab: move the work you can't do today (parts not in yet) to a new follow-up job for the same
 * customer and car – finish and invoice today's work, then book the rest for when the parts arrive.
 */
export default function SplitJob({ job, update }: { job: Job; update: (p: Partial<Job>) => void }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const lines = job.lineItems.filter((l) => !l.timeLine);
  if (lines.length < 2 || ['invoiced', 'paid', 'cancelled'].includes(job.status)) return null;

  // One line at a time – parts you're waiting on can be split from the rest of the same repair.
  const toggle = (id: string) => {
    const next = new Set(pick);
    if (next.has(id)) next.delete(id); else next.add(id);
    setPick(next);
  };
  const moving = job.lineItems.filter((l) => pick.has(l.id));
  const staying = job.lineItems.filter((l) => !pick.has(l.id));

  async function split() {
    if (!moving.length || !staying.length) return;
    setBusy(true);
    const titles = [...new Set(moving.map((l) => l.repair || l.description))].slice(0, 3).join(', ');
    const follow = await createJob({
      customerId: job.customerId, vehicleId: job.vehicleId, siteAddress: job.siteAddress, location: job.location,
      assignedTo: job.assignedTo, poNumber: job.poNumber,
      // Already approved by the customer, so it's work to book – not a quote.
      status: job.status === 'quote' ? 'quote' : 'scheduled',
      title: `Follow-up: ${titles}`,
      description: `Continued from job #${job.number} – waiting on parts.`,
      lineItems: moving,
      partsOrdered: job.partsOrdered,
    });
    update({
      lineItems: staying,
      workNotes: [job.workNotes.trim(), `Remaining work moved to job #${follow.number} (waiting on parts): ${titles}.`].filter(Boolean).join('\n'),
    });
    setBusy(false);
    setOpen(false);
    if (confirm(`Job #${follow.number} created for ${titles}. Open it now to book a time?`)) navigate(`/jobs/${follow.id}`);
  }

  if (!open) {
    return (
      <button className="btn block" onClick={() => setOpen(true)}>
        <Ico n={Split} />Split job – finish part now, the rest later
      </button>
    );
  }
  return (
    <section className="card split-job">
      <h2><Ico n={Split} />Split job</h2>
      <p className="small muted" style={{ marginTop: 0 }}>Tick the work to do <strong>another time</strong> (e.g. parts not in yet). It moves to a new job for the same customer and car; the rest stays here so you can finish and invoice it today.</p>
      {lines.map((l) => (
        <label key={l.id} className="check-row split-row">
          <input type="checkbox" checked={pick.has(l.id)} onChange={() => toggle(l.id)} />
          <span className="grow">{l.repair ? <strong>{l.repair}: </strong> : null}{l.description} <span className="muted small">× {l.qty}</span></span>
          <span className="small">{money(l.qty * l.unitPrice)}</span>
        </label>
      ))}
      <p className="small" style={{ margin: '8px 0' }}>
        Stays on this job: {staying.length} line{staying.length === 1 ? '' : 's'} · Moves to a new job: {moving.length}
      </p>
      {moving.length > 0 && !staying.length && (
        <p className="small error" style={{ margin: '0 0 8px' }}>Leave at least one line here for today's work – to move the whole job, just change its booking time instead.</p>
      )}
      <div className="row wrap">
        <button className="btn primary grow" disabled={busy || !moving.length || !staying.length} onClick={() => void split()}>
          {busy ? 'Splitting…' : `Move ${moving.length} to a new job`}
        </button>
        <button className="btn ghost" onClick={() => { setOpen(false); setPick(new Set()); }}>Cancel</button>
      </div>
    </section>
  );
}
