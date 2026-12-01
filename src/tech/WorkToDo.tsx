import { CircleCheck, ClipboardCheck } from 'lucide-react';
import Ico from '../components/Ico';
import type { Job } from '../types';

/**
 * Technician app: the work on this job (from the quote the customer approved, or what the office added) –
 * descriptions and quantities only, no prices. Tick each repair off as it's done.
 */
export default function WorkToDo({ job, update }: { job: Job; update: (p: Partial<Job>) => void }) {
  const lines = job.lineItems.filter((l) => !l.timeLine && l.description.trim());
  if (!lines.length) return null;
  const groups = new Map<string, typeof lines>();
  for (const l of lines) {
    const k = l.repair?.trim() || 'Job';
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  const done = new Set(job.doneRepairs ?? []);
  const toggle = (k: string) => update({ doneRepairs: done.has(k) ? [...done].filter((x) => x !== k) : [...done, k] });
  const fresh = job.approvedWork && Date.now() - new Date(job.approvedWork.at).getTime() < 7 * 86400e3;

  return (
    <section className="card work-to-do">
      <h2><Ico n={ClipboardCheck} />Work to do</h2>
      {fresh && (
        <p className="banner" style={{ margin: '0 0 10px' }}>
          <span><Ico n={CircleCheck} /><strong>Customer approved</strong> {job.approvedWork!.repairs.join(', ')}
            <small className="muted"> · {new Date(job.approvedWork!.at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}</small></span>
        </p>
      )}
      {[...groups].map(([k, ls]) => (
        <div key={k} className={`wtd-group${done.has(k) ? ' done' : ''}`}>
          <button type="button" className={`task-check ${done.has(k) ? 'on' : ''}`} onClick={() => toggle(k)} aria-pressed={done.has(k)}>
            {done.has(k) ? '✓ Done' : 'Mark done'}
          </button>
          <div className="grow">
            {groups.size > 1 || k !== 'Job' ? <strong>{k}</strong> : null}
            <ul>
              {ls.map((l) => <li key={l.id}>{l.description}{l.type === 'part' && l.qty !== 1 ? ` × ${l.qty}` : ''}</li>)}
            </ul>
          </div>
        </div>
      ))}
    </section>
  );
}
