import Ico from '../components/Ico';
import { CalendarCheck, CalendarOff, Wrench } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import Board from './Board';
import { useCloud } from '../cloud/CloudProvider';
import { Link } from 'react-router-dom';
import JobCard from '../components/JobCard';
import AddressInput from '../components/AddressInput';
import { Empty, Field, PageHeader } from '../components/ui';
import { db } from '../db';
import { useLookups, useSettings } from '../hooks';
import type { TimeOff } from '../types';
import { addDays, dayKey, fmtTime, startOfWeek, STATUS, uid } from '../utils';

export default function Schedule() {
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const settings = useSettings();
  const { can } = useCloud();
  const hasWorkshop = settings.businessType !== 'mobile' && can('workshop');
  const [chosen, setView] = useState<'board' | 'week' | null>(null);
  const view = chosen ?? (settings.businessType === 'workshop' ? 'board' : 'week');
  const { customerMap, vehicleMap } = useLookups();
  const jobs = useLiveQuery(() => db.jobs.toArray(), []) ?? [];
  const timeOff = settings.timeOff ?? [];
  const [adding, setAdding] = useState(false);

  const visible = jobs.filter((j) => j.status !== 'cancelled');
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const todayKey = dayKey(new Date());
  const unscheduled = visible.filter(
    (j) => !j.scheduledStart && (j.status === 'quote' || j.status === 'scheduled' || j.status === 'in_progress'),
  );

  const label = `${weekStart.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })} – ${addDays(weekStart, 6).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}`;

  const toggle = hasWorkshop && (
    <div className="seg two">
      <button className={view === 'board' ? 'on solid' : ''} onClick={() => setView('board')}><Ico n={Wrench} />Workshop board</button>
      <button className={view === 'week' ? 'on solid' : ''} onClick={() => setView('week')}><Ico n={CalendarCheck} />Week</button>
    </div>
  );

  if (hasWorkshop && view === 'board')
    return (
      <>
        <PageHeader title="Workshop" />
        {toggle}
        <Board />
      </>
    );

  return (
    <>
      <PageHeader title="Schedule" />
      {toggle}
      <div className="row between week-nav">
        <button className="btn" onClick={() => setWeekStart(addDays(weekStart, -7))}>‹ Prev</button>
        <button className="btn ghost" onClick={() => setWeekStart(startOfWeek(new Date()))}>{label}</button>
        <button className="btn" onClick={() => setWeekStart(addDays(weekStart, 7))}>Next ›</button>
      </div>

      <div className="row wrap" style={{ marginBottom: 8 }}>
        <button className="btn" onClick={() => setAdding(!adding)}><Ico n={CalendarOff} />Add time off</button>
      </div>
      {adding && <TimeOffForm onDone={() => setAdding(false)} existing={timeOff} />}

      <div className="week">
      {days.map((d) => {
        const key = dayKey(d);
        const dayJobs = visible
          .filter((j) => j.scheduledStart && dayKey(new Date(j.scheduledStart)) === key)
          .map((j) => ({ at: j.scheduledStart, job: j, off: null as TimeOff | null }));
        const dayOff = timeOff.filter((t) => dayKey(new Date(t.start)) === key).map((t) => ({ at: t.start, job: null, off: t }));
        const items = [...dayJobs, ...dayOff].sort((a, b) => a.at.localeCompare(b.at));
        return (
          <section key={key} className={`day${key === todayKey ? ' today' : ''}${items.length ? '' : ' empty'}`}>
            <h3>{d.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'short' })}</h3>
            {items.length ? (
              items.map(({ job: j, off }) => {
                if (off) return (
                  <div key={off.id} className="slot busy-slot">
                    <span className="slot-time">{offLength(off)}</span>
                    <span className="slot-body">
                      <strong>{off.title || 'Time off'}</strong>
                      {off.address && <span className="muted small">{off.address}</span>}
                    </span>
                    <button className="icon-btn danger" aria-label={`Remove ${off.title || 'time off'}`}
                      onClick={() => void db.settings.update('settings', { timeOff: timeOff.filter((x) => x.id !== off.id) })}>✕</button>
                  </div>
                );
                if (!j) return null;
                const c = customerMap.get(j.customerId);
                return (
                  <Link key={j.id} to={`/jobs/${j.id}`} className="slot" style={{ borderLeftColor: STATUS[j.status].color }}>
                    <span className="slot-time">{fmtTime(j.scheduledStart)}</span>
                    <span className="slot-body">
                      <strong>{c?.name || 'No customer'}</strong> {j.title && `– ${j.title}`}
                      <span className="muted small">{j.location === 'workshop' ? <><Ico n={Wrench} />In workshop</> : j.siteAddress || c?.address}</span>
                    </span>
                  </Link>
                );
              })
            ) : (
              <p className="muted small">Nothing booked</p>
            )}
          </section>
        );
      })}

      </div>

      <h2>Unscheduled</h2>
      {unscheduled.length ? (
        unscheduled.map((j) => (
          <JobCard key={j.id} job={j} customer={customerMap.get(j.customerId)} vehicle={vehicleMap.get(j.vehicleId)} gst={settings.gstRegistered} showTime={false} />
        ))
      ) : (
        <Empty>Every open job has a booking time.</Empty>
      )}
    </>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Add time off: a half day, a day or a holiday off, an appointment, a shift at another job. The form stays
 *  open with the same times and place, so several dates (or a roster) can be entered one after another. */
export function TimeOffForm({ existing, onDone, onSave }: {
  existing: TimeOff[];
  onDone: () => void;
  /** Save the new list here instead of straight to the database (a page that saves the whole settings itself). */
  onSave?: (list: TimeOff[]) => void;
}) {
  // Start from the last part-day entry's times and place (all-day entries have no useful times).
  const last = [...existing].reverse().find((t) => offLength(t) !== 'All day');
  const today = localDate(new Date());
  const [f, setF] = useState({
    date: today,
    toDate: today,
    allDay: false,
    from: last ? fmtClock(last.start) : '12:00',
    until: last ? fmtClock(last.end) : '17:00',
    title: last?.title ?? '',
    address: last?.address ?? '',
  });
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    const [y, m, d] = f.date.split('-').map(Number);
    const [ty, tm, td] = (f.toDate || f.date).split('-').map(Number);
    const first = new Date(y, m - 1, d);
    const lastDay = new Date(ty, tm - 1, td);
    if (lastDay < first) return setErr('"To" date is before the start date.');
    const n = Math.round((lastDay.getTime() - first.getTime()) / 86400_000) + 1;
    if (n > 62) return setErr('Add at most two months at a time.');
    const [fh, fm] = (f.allDay ? '00:00' : f.from).split(':').map(Number);
    const [uh, um] = (f.allDay ? '23:59' : f.until).split(':').map(Number);
    const added: TimeOff[] = [];
    for (let i = 0; i < n; i++) {
      const start = new Date(y, m - 1, d + i, fh, fm);
      const end = new Date(y, m - 1, d + i, uh, um);
      if (end <= start) end.setDate(end.getDate() + 1); // overnight
      added.push({ id: uid(), start: start.toISOString(), end: end.toISOString(), title: f.title.trim() || 'Time off', address: f.address.trim() || undefined });
    }
    // Keep the list short: drop time off that finished more than a week ago.
    const cutoff = Date.now() - 7 * 86400_000;
    const kept = existing.filter((x) => Date.parse(x.end) > cutoff);
    if (onSave) onSave([...kept, ...added]);
    else await db.settings.update('settings', { timeOff: [...kept, ...added] });
    const fmt = (x: Date) => x.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
    setMsg(n > 1 ? `Added ${fmt(first)} to ${fmt(lastDay)}.` : `Added ${fmt(first)}. Change the date to add another.`);
    const next = localDate(new Date(ty, tm - 1, td + 1));
    setF({ ...f, date: next, toDate: next });
  }

  return (
    <form className="card grid" onSubmit={(e) => void add(e)}>
      <h2 className="wide">Add time off</h2>
      <p className="wide small muted" style={{ margin: 0 }}>
        A half day, a day off, a holiday, an appointment or a shift somewhere else. Online booking won't offer these times.
        If you add where you'll be, it also leaves time to drive there and back.
      </p>
      <Field label="What"><input value={f.title} placeholder="e.g. Christmas party" onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <Field label="All day">
        <label className="row" style={{ gap: 8, alignItems: 'center', minHeight: 44 }}>
          <input type="checkbox" style={{ width: 22, height: 22, minHeight: 0 }} checked={f.allDay} onChange={(e) => setF({ ...f, allDay: e.target.checked })} />
          No jobs at all that day
        </label>
      </Field>
      <Field label="Date"><input type="date" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value, toDate: f.toDate < e.target.value || f.toDate === f.date ? e.target.value : f.toDate })} /></Field>
      <Field label="To (for more than one day)"><input type="date" value={f.toDate} min={f.date} onChange={(e) => setF({ ...f, toDate: e.target.value })} /></Field>
      {!f.allDay && <Field label="From"><input type="time" required value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>}
      {!f.allDay && <Field label="Until"><input type="time" required value={f.until} onChange={(e) => setF({ ...f, until: e.target.value })} /></Field>}
      {!f.allDay && <Field label="Where (optional)" wide><AddressInput value={f.address} placeholder="e.g. Woombye QLD" onChange={(address) => setF({ ...f, address })} /></Field>}
      <div className="wide row wrap">
        <button className="btn primary">Add</button>
        <button type="button" className="btn" onClick={onDone}>Done</button>
      </div>
      {err && <p className="wide error" style={{ margin: 0 }}>{err}</p>}
      {msg && <p className="wide small" style={{ margin: 0 }}>{msg}</p>}
    </form>
  );
}

export function offLength(t: TimeOff) {
  const a = new Date(t.start), b = new Date(t.end);
  if (a.getHours() === 0 && a.getMinutes() === 0 && b.getHours() === 23 && b.getMinutes() === 59) return 'All day';
  return `${fmtTime(t.start)}–${fmtTime(t.end)}`;
}

function fmtClock(iso: string) {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
