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
  // Each line is ticked on its own (doneLines). Older jobs ticked whole repairs (doneRepairs) – those still count.
  const legacy = new Set(job.doneRepairs ?? []);
  const doneIds = new Set(job.doneLines ?? []);
  for (const [k, ls] of groups) if (legacy.has(k)) ls.forEach((l) => doneIds.add(l.id));
  const save = (ids: Set<string>) => update({ doneLines: [...ids], doneRepairs: [] });
  const toggleLine = (id: string) => {
    const next = new Set(doneIds);
    if (next.has(id)) next.delete(id); else next.add(id);
    save(next);
  };
  const groupDone = (ls: typeof lines) => ls.every((l) => doneIds.has(l.id));
  const toggleGroup = (ls: typeof lines) => {
    const next = new Set(doneIds);
    const all = groupDone(ls);
    ls.forEach((l) => (all ? next.delete(l.id) : next.add(l.id)));
    save(next);
  };
  const nDone = lines.filter((l) => doneIds.has(l.id)).length;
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
      {[...groups].map(([k, ls]) => {
        const all = groupDone(ls);
        const named = groups.size > 1 || k !== 'Job';
        return (
          <div key={k} className={`wtd-group${all ? ' done' : ''}`}>
            {named && (
              <div className="row between wtd-head">
                <strong>{k}</strong>
                {ls.length > 1 && (
                  <button type="button" className={`link small${all ? ' on' : ''}`} onClick={() => toggleGroup(ls)}>
                    {all ? 'Untick all' : 'Tick all'}
                  </button>
                )}
              </div>
            )}
            {ls.map((l) => {
              const d = doneIds.has(l.id);
              return (
                <button key={l.id} type="button" className={`wtd-line${d ? ' done' : ''}`} onClick={() => toggleLine(l.id)} aria-pressed={d}>
                  <span className="wtd-box" aria-hidden>{d ? '✓' : ''}</span>
                  <span className="grow">{l.description}{l.type === 'part' && l.qty !== 1 ? ` × ${l.qty}` : ''}</span>
                </button>
              );
            })}
          </div>
        );
      })}
      <p className="small muted" style={{ margin: '8px 0 0' }}>{nDone} of {lines.length} done</p>
    </section>
  );
}
