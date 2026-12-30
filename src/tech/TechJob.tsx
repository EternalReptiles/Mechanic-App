import { itemsFromTemplate, normalizeInspection } from '../inspection';
import WorkToDo from './WorkToDo';
import ScanInvoice from '../ai/ScanInvoice';
import PartsOrder from '../components/PartsOrder';
import Ico from '../components/Ico';
import { Camera, Clock, KeyRound, ListChecks, MapPin, MessageSquare, Navigation, Pause, Phone, Play, User, Wrench } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import Checklist from '../components/Checklist';
import { QuickText } from '../components/SendMessage';
import Photos from '../components/Photos';
import TaskChecklist from '../components/TaskChecklist';
import { Field, PageHeader, StatusBadge } from '../components/ui';
import { useCloud } from '../cloud/CloudProvider';
import { WalkaroundSection } from '../walkaround/WalkaroundList';
import { db } from '../db';
import { useAutosave, useSettings } from '../hooks';
import { finishJobPatch, includesInspection, inspectionProgress, missingRequired, odometerFromTasks, previousTasks, tasksFromTemplate, tasksWithOdometer, templatesFor } from '../jobTemplates';
import type { Job } from '../types';
import { firstName, fmtDateTime, mapsUrl, smsUrl, telUrl } from '../utils';
import { whenJobDone } from '../stock';
import WorkNotePicker from '../components/WorkNotePicker';
import { autoWorkNotes } from '../workNotes';
import JobTimer from '../time/JobTimer';
import JobHistory from '../components/JobHistory';
import AiNotes from '../ai/AiNotes';
import { clockOnPatch, stopAllPatch } from '../time/timer';

/** Technician's job screen: what to do, the checklist, photos, and "Mark finished". No prices. */
export default function TechJob() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const settings = useSettings();
  const { userId, memberName, can } = useCloud();
  const [job, setJob] = useState<Job | null | undefined>(undefined);
  const [err, setErr] = useState('');
  const loaded = useRef('');
  const customer = useLiveQuery(() => (job?.customerId ? db.customers.get(job.customerId) : undefined), [job?.customerId]);
  const vehicle = useLiveQuery(() => (job?.vehicleId ? db.vehicles.get(job.vehicleId) : undefined), [job?.vehicleId]);

  useEffect(() => {
    if (loaded.current === id) return;
    loaded.current = id;
    setJob(undefined);
    db.jobs.get(id).then((j) => setJob(j ?? null));
  }, [id]);
  const saved = useAutosave(job, (j) => db.jobs.put(j), id);
  // Parts from stock come off the shelf once the job is done.
  const stockBusy = useRef(false);
  useEffect(() => {
    if (!job || (job.stockDeducted && job.serviceDueSet) || stockBusy.current) return;
    stockBusy.current = true;
    void whenJobDone(job).then((patch) => {
      stockBusy.current = false;
      if (patch) setJob((j) => (j ? { ...j, ...patch } : j));
    });
  }, [job?.status, job?.stockDeducted, job?.serviceDueSet, job?.vehicleId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (job === undefined) return null;
  if (job === null) return (<><PageHeader back title="Job not found" /><Link className="btn" to="/">Back to my jobs</Link></>);

  const update = (patch: Partial<Job>) => {
    setErr('');
    setJob((j) => (j ? { ...j, ...patch } : j));
  };
  const tasks = job.tasks ?? [];
  const missing = missingRequired(tasks);
  const address = job.siteAddress || customer?.address || '';
  // Jobs with no location set (e.g. imported ones) follow how the business works.
  const inWorkshop = (job.location ?? (settings.businessType === 'workshop' ? 'workshop' : 'onsite')) === 'workshop';

  function finish() {
    setErr('');
    if (!String(job!.odometer ?? '').trim()) {
      setErr('Enter the speedo reading (km) at the top of the job first.');
      return;
    }
    if (missing.length) {
      setErr(`Fill in the required items first: ${missing.map((t) => t.label).join(', ')}.`);
      return;
    }
    const insp = inspectionProgress(job!.checklist);
    if (includesInspection(job!.tasksTemplate) && insp.done < insp.total
      && !confirm(`${insp.total - insp.done} inspection item${insp.total - insp.done > 1 ? 's' : ''} not checked yet. Finish anyway?`)) return;
    const { patch, odometer } = finishJobPatch(job!, userId);
    update({ ...patch, ...autoWorkNotes({ ...job!, ...patch }, vehicle ?? undefined, settings) });
    if (odometer && vehicle) void db.vehicles.update(vehicle.id, { odometer });
  }

  return (
    <>
      <PageHeader back title={<>Job #{job.number} <StatusBadge status={job.status} /></>} actions={<span className="muted small">{saved ? 'Saved ✓' : 'Saving…'}</span>} />

      <section className="card tech-head">
        <span className="rego big">{vehicle?.rego || 'No rego'}</span>
        <div><strong>{[vehicle?.year, vehicle?.make, vehicle?.model].filter(Boolean).join(' ') || 'Vehicle not set'}</strong></div>
        {(
          <label className="tech-odo">
            <span>Speedo (km)</span>
            <input inputMode="numeric" name="odometer" autoComplete="off" value={job.odometer} placeholder={vehicle?.odometer ? `Last: ${Number(vehicle.odometer).toLocaleString('en-AU')}` : 'e.g. 125000'}
              onChange={(e) => {
                const odometer = e.target.value.replace(/[^\d]/g, '');
                update({ odometer, tasks: tasksWithOdometer(job.tasks, odometer) });
              }}
              // The car's reading is updated once typing is done, not on every digit.
              onBlur={() => { if (job.odometer && vehicle && job.odometer !== vehicle.odometer) void db.vehicles.update(vehicle.id, { odometer: job.odometer }); }} />
          </label>
        )}
        <h2 style={{ marginTop: 10 }}>{job.title || 'Job'}</h2>
        {job.description && <p className="pre" style={{ marginBottom: 6 }}><Ico n={MessageSquare} />{job.description}</p>}
        <div className="small">
          <Ico n={Clock} />{job.scheduledStart ? fmtDateTime(job.scheduledStart) : 'No time set'}
          {inWorkshop ? <> · <Ico n={Wrench} />Workshop{job.keyTag && <> · <Ico n={KeyRound} />Key {job.keyTag}</>}</> : address ? <> · <Ico n={MapPin} />{address}</> : null}
          {job.promisedAt && ` · Ready by ${fmtDateTime(job.promisedAt)}`}
        </div>
        {customer && (
          <div className="row wrap" style={{ marginTop: 10 }}>
            <span className="small"><Ico n={User} />{customer.name}</span>
            {customer.phone && <a className="btn small" href={telUrl(customer.phone)}><Ico n={Phone} />Call</a>}
            {customer.phone && !inWorkshop && job.arrivedAt && job.status === 'in_progress' && Date.now() - new Date(job.arrivedAt).getTime() < 2 * 3600e3 && (
              <QuickText className="btn small" customer={customer} jobId={job.id} label="I'm here"
                text={`Hi ${firstName(customer.name)}, it's ${memberName(userId) || 'your mechanic'} from ${settings.businessName}. I'm here.`} />
            )}
            {customer.phone && !inWorkshop && !job.arrivedAt && (
              <QuickText className="btn small" customer={customer} jobId={job.id} label="On my way"
                text={`Hi ${firstName(customer.name)}, it's ${memberName(userId) || 'your mechanic'} from ${settings.businessName}. I'm on my way.`} />
            )}
            {address && !inWorkshop && <a className="btn small" href={mapsUrl(address)} target="_blank" rel="noreferrer"><Ico n={Navigation} />Navigate</a>}
          </div>
        )}
      </section>
      <JobHistory job={job} compact />
      <WorkToDo job={job} update={update} />

      {job.status === 'scheduled' && <button className="btn primary block big" onClick={() => void clockOnPatch(job, userId).then((p) => update({
        ...p, status: 'in_progress', ...(!inWorkshop && !job.arrivedAt ? { arrivedAt: new Date().toISOString() } : {}),
      }))}>{inWorkshop ? <><Ico n={Play} />Start job</> : <><Ico n={MapPin} />Arrived – start job</>}</button>}
      {job.arrivedAt && <p className="small muted" style={{ margin: '0 0 8px' }}><Ico n={MapPin} />Arrived {fmtDateTime(job.arrivedAt)}</p>}
      {job.status === 'waiting' && <button className="btn primary block big" onClick={() => void clockOnPatch(job, userId).then((p) => update({ ...p, status: 'in_progress' }))}><Ico n={Play} />Resume job</button>}
      {!['scheduled', 'waiting'].includes(job.status) && <JobTimer job={job} update={update} />}

      <section className="card">
        <h2><Ico n={ListChecks} />Job checklist</h2>
        {tasks.length ? (
          <>
            <p className="small muted" style={{ marginTop: 0 }}>{job.tasksTemplate}</p>
            <TaskChecklist tasks={tasks} extra={includesInspection(job.tasksTemplate) ? inspectionProgress(job.checklist) : undefined} onChange={(t) => {
              const km = odometerFromTasks(job.tasks, t);
              update(km === null ? { tasks: t } : { tasks: t, odometer: km });
              if (km && vehicle) void db.vehicles.update(vehicle.id, { odometer: km });
            }} readOnly={!!job.finishedAt} />
            {includesInspection(job.tasksTemplate) && (
              <div className="merged-inspection">
                
                <Checklist merged onQuote={() => navigate(`/jobs/${job.id}/video?quote=1`)} items={job.checklist ?? []} template={settings.checklistTemplate} onChange={(checklist) => update({ checklist })} />
              </div>
            )}
          </>
        ) : (
          <>
            <p className="small muted" style={{ marginTop: 0 }}>Pick the checklist for this job:</p>
            <div className="row wrap">
              {templatesFor(settings.jobTemplates).map((t) => (
                <button key={t.id} className="btn" onClick={() => void previousTasks(job.vehicleId, job.id).then((prev) => update({
                  tasks: tasksFromTemplate(t, job.odometer || '', prev), tasksTemplate: t.name,
                  ...(includesInspection(t.name) && !job.checklist?.length ? { checklist: itemsFromTemplate(normalizeInspection(settings.checklistTemplate)) } : {}),
                }))}>{t.name}</button>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="card">
        <h2>Parts</h2>
        <PartsOrder job={job} settings={settings} update={update} compact />
        <ScanInvoice tech onSend={(si) => update({ scannedInvoices: [...(job.scannedInvoices ?? []), si] })} />
        {(job.scannedInvoices?.length ?? 0) > 0 && <p className="small muted" style={{ marginBottom: 0 }}>{job.scannedInvoices!.length} scanned invoice{job.scannedInvoices!.length === 1 ? '' : 's'} waiting for the office.</p>}
      </section>

      <section className="card">
        <Field label="Work done / notes for the office">
          <textarea rows={4} value={job.workNotes} onChange={(e) => update({ workNotes: e.target.value })} placeholder="What you did, parts used, anything the customer should know…" />
          <WorkNotePicker job={job} vehicle={vehicle ?? undefined} settings={settings} update={update} />
        </Field>
        <AiNotes job={job} vehicle={vehicle ?? undefined} customer={customer ?? undefined} update={update} />
      </section>

      <section className="card">
        <h2><Ico n={Camera} />Photos</h2>
        <Photos jobId={job.id} />
      </section>

      {!(tasks.length && includesInspection(job.tasksTemplate)) && (
        <details className="card">
          <summary><strong>Vehicle inspection</strong> <span className="muted small">(battery, brakes, tyres…)</span></summary>
          <Checklist onQuote={() => navigate(`/jobs/${job.id}/video?quote=1`)} items={job.checklist ?? []} template={settings.checklistTemplate} onChange={(checklist) => update({ checklist })} />
        </details>
      )}

      {can('walkarounds') && (
        <WalkaroundSection
          job={job}
          onAddLines={(lines, walkId) =>
            update({ lineItems: [...job.lineItems, ...lines], appliedWalkarounds: [...(job.appliedWalkarounds ?? []), walkId] })
          }
        />
      )}

      {err && <p className="error">{err}</p>}
      {job.finishedAt ? (
        <p className="paid-note">✓ Finished {fmtDateTime(job.finishedAt)}{job.finishedBy ? ` by ${memberName(job.finishedBy) || 'you'}` : ''}</p>
      ) : (
        ['scheduled', 'in_progress', 'waiting'].includes(job.status) && (
          <>
            {job.status === 'in_progress' && <button className="btn block" onClick={() => update({ status: 'waiting', ...stopAllPatch(job) })}><Ico n={Pause} />On hold – waiting on parts</button>}
            <button className="btn primary block big" onClick={finish}>✓ Mark job finished</button>
          </>
        )
      )}
    </>
  );
}
