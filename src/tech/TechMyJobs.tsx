import Ico from '../components/Ico';
import { KeyRound, ListChecks, MapPin, Wrench } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { useCloud } from '../cloud/CloudProvider';
import SyncBadge from '../cloud/SyncBadge';
import ViewSwitch from './ViewSwitch';
import { Empty, PageHeader, StatusBadge } from '../components/ui';
import { db } from '../db';
import { useLookups } from '../hooks';
import { includesInspection, inspectionProgress, isAnswered } from '../jobTemplates';
import type { Job } from '../types';
import { dayKey, fmtDateTime, fmtTime } from '../utils';

const ACTIVE = ['scheduled', 'in_progress', 'waiting'];

/** Technician home: today's jobs only (mine, plus today's unassigned ones to take). No prices or money. */
export default function TechMyJobs() {
  const { userId, plan } = useCloud();
  const { customerMap, vehicleMap } = useLookups();
  const jobs = useLiveQuery(() => db.jobs.toArray(), []) ?? [];
  const today = dayKey(new Date());
  const mine = jobs.filter((j) => j.assignedTo === userId);
  const byTime = (a: Job, b: Job) => (a.scheduledStart || '~').localeCompare(b.scheduledStart || '~');
  const todays = mine.filter((j) => ACTIVE.includes(j.status) && (!j.scheduledStart || dayKey(new Date(j.scheduledStart)) <= today)).sort(byTime);
  // Only today's work, so the list stays short: other days are on the admin app's schedule.
  const isToday = (j: Job) => !!j.scheduledStart && dayKey(new Date(j.scheduledStart)) === today;
  const finished = mine
    .filter((j) => j.finishedAt && dayKey(new Date(j.finishedAt)) === today)
    .sort((a, b) => b.finishedAt!.localeCompare(a.finishedAt!));
  const unassigned = jobs.filter((j) => !j.assignedTo && ACTIVE.includes(j.status) && isToday(j)).sort(byTime);

  const card = (j: Job, opts: { claim?: boolean } = {}) => {
    const v = vehicleMap.get(j.vehicleId);
    const c = customerMap.get(j.customerId);
    const tasks = j.tasks ?? [];
    const insp = tasks.length && includesInspection(j.tasksTemplate) ? inspectionProgress(j.checklist) : { done: 0, total: 0 };
    const done = tasks.filter(isAnswered).length + insp.done;
    return (
      <div key={j.id} className="card tech-card">
        <Link to={`/jobs/${j.id}`} className="tech-card-link">
          <div className="row between">
            <span className="rego">{v?.rego || `#${j.number}`}</span>
            <StatusBadge status={j.status} />
          </div>
          <div><strong>{j.title || 'Job'}</strong></div>
          <div className="small muted">{[v?.year, v?.make, v?.model].filter(Boolean).join(' ')}{c ? ` · ${c.name.split(' ')[0]}` : ''}</div>
          <div className="row between small">
            <span>
              {j.scheduledStart ? (dayKey(new Date(j.scheduledStart)) === today ? `Today ${fmtTime(j.scheduledStart)}` : fmtDateTime(j.scheduledStart)) : 'No time set'}
              {j.location === 'workshop' ? <> · <Ico n={Wrench} />Workshop{j.keyTag && <> · <Ico n={KeyRound} />{j.keyTag}</>}</> : j.siteAddress ? <> · <Ico n={MapPin} />{j.siteAddress}</> : null}
            </span>
            {tasks.length > 0 && <span className="muted"><Ico n={ListChecks} />{done}/{tasks.length + insp.total}</span>}
          </div>
        </Link>
        {opts.claim && (
          <button className="btn small" onClick={() => db.jobs.update(j.id, { assignedTo: userId })}>Take this job</button>
        )}
      </div>
    );
  };

  return (
    <>
      <PageHeader title="My jobs" actions={<SyncBadge />} />
      <ViewSwitch />
      {plan.effective === 'expired' && <p className="notice small">The business's Spannr trial has ended – ask the owner to choose a plan.</p>}
      <h2>Today</h2>
      {todays.length ? todays.map((j) => card(j)) : <Empty>No jobs for you today.</Empty>}
      {unassigned.length > 0 && (<><h2>Today – not assigned yet</h2>{unassigned.map((j) => card(j, { claim: true }))}</>)}
      {finished.length > 0 && (<><h2>Done today</h2>{finished.map((j) => card(j))}</>)}
    </>
  );
}
