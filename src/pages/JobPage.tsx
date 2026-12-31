import { itemsFromTemplate, normalizeInspection } from '../inspection';
import SplitJob from '../components/SplitJob';
import PartsOrder, { PartsToAdd } from '../components/PartsOrder';
import Ico from '../components/Ico';
import { CalendarCheck, Car, CircleCheck, ClipboardList, FilePlus, FileText, Hand, ListChecks, MapPin, Navigation, Pause, PenLine, Phone, Play, Receipt, Timer, TriangleAlert, Truck, Wrench } from 'lucide-react';
import JobProfit from '../components/JobProfit';
import ScanInvoice from '../ai/ScanInvoice';
import AddressInput from '../components/AddressInput';
import { useLiveQuery } from 'dexie-react-hooks';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import Checklist from '../components/Checklist';
import CustomerVehiclePicker from '../components/CustomerVehiclePicker';
import LineItems from '../components/LineItems';
import Photos from '../components/Photos';
import SignaturePad from '../components/SignaturePad';
import { Field, PageHeader, StatusBadge } from '../components/ui';
import { useCloud } from '../cloud/CloudProvider';
import ApprovalList, { WalkaroundSection } from '../walkaround/WalkaroundList';
import SendSignoff from '../walkaround/SendSignoff';
import JobMessages from '../components/JobMessages';
import BookingStatus from '../components/BookingStatus';
import WorkNotePicker from '../components/WorkNotePicker';
import { autoWorkNotes } from '../workNotes';
import { syncNow } from '../cloud/sync';
import Upgrade from '../components/Upgrade';
import TaskChecklist from '../components/TaskChecklist';
import { finishJobPatch, includesInspection, inspectionProgress, missingRequired, odometerFromTasks, previousTasks, tasksFromTemplate, tasksWithOdometer, templatesFor } from '../jobTemplates';
import JobCardPayment from '../payments/JobCardPayment';
import { QuickText } from '../components/SendMessage';
import TextThread from '../messages/TextThread';
import TapToPay from '../payments/TapToPay';
import { quoteOutcome, PREF_TIME, preferredWhen } from '../walkaround/model';
import { db, deleteJob } from '../db';
import { useAutosave, useSettings } from '../hooks';
import type { Job, JobStatus, PaymentMethod, Vehicle } from '../types';
import { fillServiceDueFromHistory, isServiceJob, whenJobDone } from '../stock';
import JobTimer from '../time/JobTimer';
import JobHistory from '../components/JobHistory';
import AiNotes from '../ai/AiNotes';
import AiQuote from '../ai/AiQuote';
import { billableHours, clockOnPatch, stopAllPatch } from '../time/timer';
import { nextServiceKmFrom,
  dayKey,
  fillTemplate,
  addMonthsISO,
  daysUntil,
  firstName,
  vehicleLabel,
  fmtDateTime,
  fmtDay,
  fromLocalInput,
  mapsUrl,
  money,
  PAYMENT_LABEL,
  smsUrl,
  STATUS,
  STATUS_ORDER,
  telUrl,
  toLocalInput,
  totals,
  uid,
} from '../utils';

const NEXT_STEP: Partial<Record<JobStatus, { label: ReactNode; to: JobStatus }>> = {
  quote: { label: <><Ico n={CalendarCheck} />Quote accepted – book it in</>, to: 'scheduled' },
  scheduled: { label: <><Ico n={Play} />Start job</>, to: 'in_progress' },
  in_progress: { label: <><Ico n={CircleCheck} />Job complete</>, to: 'completed' },
  waiting: { label: <><Ico n={Play} />Resume job</>, to: 'in_progress' },
  completed: { label: <><Ico n={Receipt} />Create invoice</>, to: 'invoiced' },
};

const TABS = [
  { key: 'details', label: 'Details' },
  { key: 'inspection', label: 'Inspection' },
  { key: 'billing', label: 'Billing' },
  { key: 'photos', label: 'Photos & sign' },
] as const;
type Tab = (typeof TABS)[number]['key'];

export default function JobPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'details';
  const settings = useSettings();
  const { team, can, userId, memberName, isAdmin } = useCloud();
  const [job, setJob] = useState<Job | null | undefined>(undefined);
  const [signing, setSigning] = useState(false);
  const [sentCount, setSentCount] = useState(0);
  const [paying, setPaying] = useState<{ method: PaymentMethod; day: string } | null>(null);
  const deleted = useRef(false);

  const customer = useLiveQuery(() => (job?.customerId ? db.customers.get(job.customerId) : undefined), [job?.customerId]);
  const vehicle = useLiveQuery(() => (job?.vehicleId ? db.vehicles.get(job.vehicleId) : undefined), [job?.vehicleId]);
  useEffect(() => { if (vehicle && !vehicle.nextServiceDate) void fillServiceDueFromHistory(vehicle.id); }, [vehicle?.id, vehicle?.nextServiceDate]); // eslint-disable-line react-hooks/exhaustive-deps
  const photoCount = useLiveQuery(() => db.photos.where('jobId').equals(id).count(), [id]) ?? 0;

  useEffect(() => {
    setJob(undefined);
    deleted.current = false;
    db.jobs.get(id).then((j) => setJob(j ?? null));
  }, [id]);

  // Saves every change automatically, including when leaving the screen or locking the phone.
  const saved = useAutosave(job, (j) => !deleted.current && db.jobs.put(j), id);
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
  if (job === null)
    return (
      <>
        <PageHeader title="Job not found" back />
        <Link to="/jobs" className="btn">Back to jobs</Link>
      </>
    );

  const update = (patch: Partial<Job>) => setJob((j) => (j ? { ...j, ...patch } : j));
  const updateVehicle = (patch: Partial<Vehicle>) => vehicle && db.vehicles.update(vehicle.id, patch);
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });

  function setStatus(to: JobStatus, paymentMethod?: PaymentMethod, paidAt?: string) {
    const patch: Partial<Job> = { status: to, ...(['completed', 'invoiced', 'paid', 'cancelled', 'waiting'].includes(to) ? stopAllPatch(job!) : {}) };
    const now = new Date().toISOString();
    if ((to === 'invoiced' || to === 'paid') && !job!.invoicedAt) patch.invoicedAt = now;
    if (to === 'paid') {
      patch.paidAt = paidAt || job!.paidAt || now;
      if (paymentMethod) patch.paymentMethod = paymentMethod;
    }
    // Taking a job back from paid (e.g. tapped Cash by mistake): it's not paid any more.
    if (job!.status === 'paid' && to !== 'paid') { patch.paidAt = ''; patch.paymentMethod = undefined; }
    if (['completed', 'invoiced', 'paid'].includes(to) && !['completed', 'invoiced', 'paid'].includes(job!.status)) Object.assign(patch, autoWorkNotes(job!, vehicle, settings));
    if (to === 'invoiced') setTab('billing');
    update(patch);
  }

  function setNextService() {
    const km = Number(String(job!.odometer || vehicle?.odometer || '').replace(/\D/g, ''));
    updateVehicle({
      nextServiceDate: addMonthsISO(settings.serviceIntervalMonths),
      nextServiceKm: km ? String(nextServiceKmFrom(km, settings.serviceIntervalKm || 10000)) : vehicle?.nextServiceKm ?? '',
    });
  }

  async function remove() {
    if (!confirm(`Delete job #${job!.number}? This cannot be undone.`)) return;
    deleted.current = true;
    await deleteJob(job!.id);
    navigate('/jobs', { replace: true });
  }

  const next = NEXT_STEP[job.status];
  // Jobs with no location set (e.g. imported ones) follow how the business works.
  const inWorkshop = (job.location ?? (settings.businessType === 'workshop' ? 'workshop' : 'onsite')) === 'workshop';
  const vehicleName = vehicle ? [vehicle.make, vehicle.model].filter(Boolean).join(' ') || vehicle.rego : 'car';
  const readyText = customer
    ? fillTemplate(settings.readyMessage, {
        name: firstName(customer.name),
        business: settings.businessName,
        vehicle: vehicleName,
        rego: vehicle?.rego ?? '',
        total: money(totals(job.lineItems, settings.gstRegistered).total),
      })
    : '';
  const nowISO = () => new Date().toISOString();
  const address = job.siteAddress || customer?.address || '';
  const t = totals(job.lineItems, settings.gstRegistered);
  const flagged = (job.checklist ?? []).filter((c) => c.result === 'attention' || c.result === 'urgent').length;
  const serviceDue = vehicle?.nextServiceDate;
  const showServicePrompt =
    vehicle && (job.status === 'completed' || job.status === 'invoiced') && (!serviceDue || daysUntil(serviceDue) < 30);

  return (
    <>
      <PageHeader
        back
        title={<>Job #{job.number} <StatusBadge status={job.status} /></>}
        actions={<span className="muted small">{saved ? 'Saved ✓' : 'Saving…'}</span>}
      />
      {(customer || vehicle) && (
        <p className="job-who">
          {customer && <Link to={`/customers/${customer.id}`}>{customer.name || 'Customer'}</Link>}
          {customer && vehicle && ' · '}
          {vehicle && vehicleLabel(vehicle)}
        </p>
      )}

      {next && (
        <button className="btn primary block big" onClick={() => next.to === 'in_progress'
          ? void clockOnPatch(job, userId).then((p) => {
            setStatus('in_progress');
            update({ ...p, ...(job.status === 'scheduled' && !inWorkshop && !job.arrivedAt ? { arrivedAt: nowISO() } : {}) });
          })
          : setStatus(next.to)}>
          {job.status === 'scheduled' && !inWorkshop ? <><Ico n={MapPin} />Arrived – start job</> : next.label}
        </button>
      )}
      {job.status === 'in_progress' && (
        <button className="btn block" onClick={() => setStatus('waiting')}><Ico n={Pause} />On hold – waiting on parts / approval</button>
      )}
      {(['in_progress', 'waiting'].includes(job.status) || (job.timeEntries?.length ?? 0) > 0) && <JobTimer job={job} update={update} />}
      {job.status === 'invoiced' && (
        <div className="pay-row">
          <span className="small muted">Payment received ({money(t.total)}):</span>
          <div className="row">
            {(['cash', 'card', 'transfer'] as const).map((m) => (
              <button key={m} className={`btn grow${paying?.method === m ? ' primary' : paying ? '' : ' primary'}`}
                onClick={() => setPaying({ method: m, day: dayKey(new Date()) })}>{PAYMENT_LABEL[m]}</button>
            ))}
          </div>
          {paying && (
            <div className="pay-confirm">
              <label className="pay-date">
                <span className="small muted">Paid on</span>
                <input type="date" value={paying.day} max={dayKey(new Date())} onChange={(e) => e.target.value && setPaying({ ...paying, day: e.target.value })} />
              </label>
              <div className="row">
                <button className="btn primary grow" onClick={() => {
                  const [y, m, d] = paying.day.split('-').map(Number);
                  const today = paying.day === dayKey(new Date());
                  setStatus('paid', paying.method, today ? undefined : new Date(y, m - 1, d, 12).toISOString());
                  setPaying(null);
                }}>✓ Confirm {PAYMENT_LABEL[paying.method].toLowerCase()}</button>
                <button className="btn ghost" onClick={() => setPaying(null)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}
      {job.status === 'paid' && (
        <p className="paid-note">
          ✓ Paid {job.paymentMethod ? `by ${PAYMENT_LABEL[job.paymentMethod].toLowerCase()} ` : ''}
          {job.paidAt && `on ${new Date(job.paidAt).toLocaleDateString('en-AU')}`}
          <button className="link small" style={{ marginLeft: 8 }} onClick={() => {
            if (confirm(job.paymentMethod === 'card'
              ? 'Mark this job as not paid yet? (This only changes the job – it doesn\'t refund a card payment.)'
              : 'Mark this job as not paid yet?')) setStatus('invoiced');
          }}>Undo</button>
        </p>
      )}

      {showServicePrompt && (
        <div className="banner">
          <span>
            {serviceDue ? `Next service was due ${fmtDay(serviceDue)}.` : 'No next-service reminder set for this car.'}
          </span>
          <button className="btn" onClick={setNextService}>
            Remind in {settings.serviceIntervalMonths} months
          </button>
        </div>
      )}

      <div className="row wrap quick-actions job-quick">
        {customer?.phone && <a className="btn" href={telUrl(customer.phone)}><Ico n={Phone} />Call</a>}
        {job.arrivedAt && <span className="pill-ok"><Ico n={MapPin} />Arrived {fmtDateTime(job.arrivedAt)}</span>}
        {customer?.phone && !inWorkshop && job.arrivedAt && job.status === 'in_progress' && Date.now() - new Date(job.arrivedAt).getTime() < 2 * 3600e3 && (
          <QuickText customer={customer} jobId={job.id} label="I'm here"
            text={`Hi ${firstName(customer.name)}, it's ${settings.businessName}. I'm here.`} />
        )}
        {customer?.phone && !inWorkshop && !job.arrivedAt && (
          <QuickText customer={customer} jobId={job.id} label="On my way"
            text={`Hi ${firstName(customer.name)}, it's ${settings.businessName}. I'm on my way and should be with you shortly.`} />
        )}
        {address && !inWorkshop && <a className="btn" href={mapsUrl(address)} target="_blank" rel="noreferrer"><Ico n={Navigation} />Navigate</a>}
        {customer?.phone && inWorkshop && (
          <QuickText customer={customer} jobId={job.id} label="Car's ready" text={readyText} />
        )}
      </div>

      <div className="tabs" role="tablist">
        {TABS.map((x) => (
          <button key={x.key} role="tab" aria-selected={tab === x.key} className={tab === x.key ? 'on' : ''} onClick={() => setTab(x.key)}>
            {x.label}
            {x.key === 'inspection' && flagged > 0 && <span className="dot">{flagged}</span>}
            {x.key === 'photos' && photoCount > 0 && <span className="dot muted-dot">{photoCount}</span>}
          </button>
        ))}
      </div>

      {job.customerReply && (
        <div className={`banner ${job.customerReply.answer === 'cancel' ? 'attention' : ''}`}>
          <span>
            {job.customerReply.answer === 'confirmed'
              ? `✓ ${customer?.name?.split(' ')[0] || 'The customer'} confirmed this booking by text`
              : <><Ico n={TriangleAlert} />{`${customer?.name?.split(' ')[0] || 'The customer'} replied C – they want to cancel or change this booking`}</>}
            <span className="small muted"> · {new Date(job.customerReply.at).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
          </span>
          <button className="link small" onClick={() => update({ customerReply: undefined })}>Clear</button>
        </div>
      )}

      {tab === 'details' && (
        <div className="tab-body">
          <TextThread customer={customer} jobId={job.id} />
          <section className="card">
            <h2>Customer &amp; vehicle</h2>
            <CustomerVehiclePicker
              customerId={job.customerId}
              vehicleId={job.vehicleId}
              onChange={(c, v) =>
                update({
                  customerId: c?.id ?? '',
                  vehicleId: v?.id ?? '',
                  siteAddress: job.siteAddress || c?.address || '',
                })
              }
            />
            {vehicle && (
              <div className="grid two-up vehicle-extra">
                <Field label="Odometer (km)">
                  <input inputMode="numeric" name="odometer" autoComplete="off" value={job.odometer} placeholder={vehicle.odometer ? `Last: ${vehicle.odometer}` : ''}
                    onChange={(e) => {
                      update({ odometer: e.target.value, tasks: tasksWithOdometer(job.tasks, e.target.value) });
                      updateVehicle({ odometer: e.target.value });
                    }} />
                </Field>
                <Field label="Next service due">
                  <input type="date" value={vehicle.nextServiceDate ?? ''} onChange={(e) => updateVehicle({ nextServiceDate: e.target.value })} />
                  {!vehicle.nextServiceDate && <small className="muted">{isServiceJob(job) ? 'Fills in when this service is finished' : 'Fills in after its next service'}</small>}
                </Field>
              </div>
            )}
          </section>
          <JobHistory job={job} />

          {inWorkshop && (
            <section className="card grid">
              <h2 className="wide">Workshop check-in</h2>
              <Field label="Key tag #">
                <input inputMode="numeric" value={job.keyTag ?? ''} onChange={(e) => update({ keyTag: e.target.value })} />
              </Field>
              <Field label="Promised ready by">
                <input type="datetime-local" value={toLocalInput(job.promisedAt ?? '')} onChange={(e) => update({ promisedAt: fromLocalInput(e.target.value) })} />
              </Field>
              <div className="wide row wrap">
                {job.droppedOffAt ? (
                  <span className="pill-ok">✓ Dropped off {fmtDateTime(job.droppedOffAt)}</span>
                ) : (
                  <button className="btn" onClick={() => update({ droppedOffAt: nowISO() })}><Ico n={Car} />Car dropped off</button>
                )}
                {job.collectedAt ? (
                  <span className="pill-ok">✓ Collected {fmtDateTime(job.collectedAt)}</span>
                ) : (
                  job.droppedOffAt && <button className="btn" onClick={() => update({ collectedAt: nowISO() })}><Ico n={Hand} />Car collected</button>
                )}
              </div>
            </section>
          )}

          <section className="card grid two-up">
            <h2 className="wide">Job</h2>
            {(settings.businessType === 'both' || (settings.businessType === 'mobile') === inWorkshop) && (
              <div className="seg wide two">
                <button className={!inWorkshop ? 'on solid' : ''} onClick={() => update({ location: 'onsite' })}><Ico n={Truck} />At customer</button>
                <button className={inWorkshop ? 'on solid' : ''} onClick={() => update({ location: 'workshop' })}><Ico n={Wrench} />In workshop</button>
              </div>
            )}
            {team.length > 1 && can('workshop') && (
              <Field label="Technician" wide>
                <select value={job.assignedTo ?? ''} onChange={(e) => update({ assignedTo: e.target.value })}>
                  <option value="">— Unassigned —</option>
                  {team.map((t) => <option key={t.userId} value={t.userId}>{t.name}</option>)}
                </select>
              </Field>
            )}
            <Field label="What's the job?" wide>
              <input value={job.title} placeholder="e.g. Logbook service, brake pads" onChange={(e) => update({ title: e.target.value })} />
            </Field>
            {(customer?.account?.enabled || job.poNumber) && (
              <Field label={`PO number${customer?.account?.requirePO ? ' (required)' : ''}`} wide>
                <input value={job.poNumber ?? ''} placeholder="Customer's purchase order number" onChange={(e) => update({ poNumber: e.target.value })} />
                {customer?.account?.requirePO && !job.poNumber && <small className="error">{customer.name} needs a PO number on every job.</small>}
              </Field>
            )}
            <Field label="Booking time" wide>
              <input type="datetime-local" value={toLocalInput(job.scheduledStart)}
                onChange={(e) => update({
                  scheduledStart: fromLocalInput(e.target.value),
                  status: job.status === 'quote' && e.target.value ? 'scheduled' : job.status,
                  bookedAt: undefined,
                })} />
            </Field>
            {job.preferredDate && !job.scheduledStart && (
              <div className="notice wide row between wrap" style={{ gap: 8 }}>
                <span><strong>Customer would like:</strong> {fmtDay(job.preferredDate)}{job.preferredTime && job.preferredTime !== 'any' ? `, ${PREF_TIME[job.preferredTime]}` : ''}</span>
                <button className="btn small primary" onClick={() => update({
                  scheduledStart: fromLocalInput(`${job.preferredDate}T${job.preferredTime === 'afternoon' ? '13:00' : '08:00'}`),
                  status: job.status === 'quote' ? 'scheduled' : job.status,
                  bookedAt: undefined,
                })}>Use this date</button>
              </div>
            )}
            <Field label="Duration">
              <select value={job.durationMins} onChange={(e) => update({ durationMins: Number(e.target.value) })}>
                {[30, 60, 90, 120, 180, 240, 360, 480].map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} hr`}</option>)}
              </select>
            </Field>
            <Field label="Status">
              <select value={job.status} onChange={(e) => setStatus(e.target.value as JobStatus)}>
                {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
              </select>
            </Field>
            <BookingStatus job={job} customer={customer ?? undefined} settings={settings} onBook={() => {
              const booked: Job = { ...job, status: 'scheduled', bookedAt: new Date().toISOString() };
              setJob(booked);
              void db.jobs.put(booked).then(() => syncNow()).catch(() => undefined);
            }} />
            <JobMessages jobId={job.id} />
            {!inWorkshop && (
              <Field label="Where's the car?" wide>
                <AddressInput value={job.siteAddress} placeholder={customer?.address || 'Address'} onChange={(siteAddress) => update({ siteAddress })} />
              </Field>
            )}
            <Field label="Customer says…" wide>
              <textarea rows={2} value={job.description} placeholder="Noise from front left when braking…" onChange={(e) => update({ description: e.target.value })} />
            </Field>
            <Field label="Work done & recommendations (on invoice)" wide>
              <textarea rows={job.workNotes ? 5 : 3} value={job.workNotes} onChange={(e) => update({ workNotes: e.target.value })} />
              <WorkNotePicker job={job} vehicle={vehicle} settings={settings} update={update} />
              <AiNotes job={job} vehicle={vehicle} customer={customer} update={update} />
            </Field>
          </section>
          <button className="btn ghost danger small delete-job" onClick={remove}>Delete job</button>
        </div>
      )}

      {tab === 'inspection' && (
        <>
        <section className="card">
          <h2><Ico n={ListChecks} />Job checklist</h2>
          {job.tasks?.length ? (
            <>
              <p className="small muted" style={{ marginTop: 0 }}>
                {job.tasksTemplate}
                {job.finishedAt && ` · finished ${fmtDateTime(job.finishedAt)}${job.finishedBy ? ` by ${memberName(job.finishedBy)}` : ''}`}
              </p>
              <TaskChecklist tasks={job.tasks} extra={includesInspection(job.tasksTemplate) ? inspectionProgress(job.checklist) : undefined} onChange={(tasks) => {
                const km = odometerFromTasks(job.tasks, tasks);
                update(km === null ? { tasks } : { tasks, odometer: km });
                if (km) void updateVehicle({ odometer: km });
              }} />
              {includesInspection(job.tasksTemplate) && (
                <div className="merged-inspection">
                  
                  <Checklist merged onQuote={can('walkarounds') ? () => navigate(`/jobs/${job.id}/video?quote=1`) : undefined} items={job.checklist ?? []} template={settings.checklistTemplate} onChange={(checklist) => update({ checklist })} />
                </div>
              )}
              {!job.finishedAt && (
                <button className="btn primary block" onClick={() => {
                  const miss = missingRequired(job.tasks);
                  if (miss.length) return alert(`Still to do: ${miss.map((t) => t.label).join(', ')}`);
                  const insp = inspectionProgress(job.checklist);
                  if (includesInspection(job.tasksTemplate) && insp.done < insp.total
                    && !confirm(`${insp.total - insp.done} inspection item${insp.total - insp.done > 1 ? 's' : ''} not checked yet. Finish anyway?`)) return;
                  const { patch, odometer } = finishJobPatch(job, userId);
                  update({ ...patch, ...autoWorkNotes({ ...job, ...patch }, vehicle, settings) });
                  if (odometer && vehicle) void db.vehicles.update(vehicle.id, { odometer });
                }}>✓ Mark job finished</button>
              )}
              <button className="btn ghost small" onClick={() => confirm('Remove this checklist from the job?') && update({ tasks: undefined, tasksTemplate: undefined })}>Remove checklist</button>
            </>
          ) : (
            <>
              <p className="small muted" style={{ marginTop: 0 }}>Give the technician a checklist to fill in (with measurements like oil litres).</p>
              <div className="row wrap">
                {templatesFor(settings.jobTemplates).map((t) => (
                  <button key={t.id} className="btn" onClick={() => void previousTasks(job.vehicleId, job.id).then((prev) => update({
                    tasks: tasksFromTemplate(t, job.odometer || '', prev), tasksTemplate: t.name,
                    // A service also starts the vehicle inspection, in the same list.
                    ...(includesInspection(t.name) && !job.checklist?.length ? { checklist: itemsFromTemplate(normalizeInspection(settings.checklistTemplate)) } : {}),
                  }))}>{t.name}</button>
                ))}
              </div>
            </>
          )}
        </section>
        <section className="card">
          {!(job.tasks?.length && includesInspection(job.tasksTemplate)) && <>
            <h2>Vehicle inspection</h2>
            <Checklist onQuote={can('walkarounds') ? () => navigate(`/jobs/${job.id}/video?quote=1`) : undefined} items={job.checklist ?? []} template={settings.checklistTemplate} onChange={(checklist) => update({ checklist })} />
          </>}
          {(job.checklist?.length ?? 0) > 0 && (
            <Link className="btn block" to={`/jobs/${job.id}/report`}><Ico n={ClipboardList} />View inspection report</Link>
          )}
          {(job.checklist?.length ?? 0) > 0 && ['quote', 'scheduled'].includes(job.status) ? (
            <p className="small muted" style={{ marginBottom: 0 }}>Tip: the inspection results and your video can go with the quote in one text – Billing tab → Send quote to approve.</p>
          ) : null}
        </section>
        <AiQuote job={job} vehicle={vehicle} labourRate={settings.labourRate} update={update} />
        {!can('walkarounds') ? <Upgrade feature="walkarounds" what="Video walk-arounds" /> : <WalkaroundSection job={job} showList={false} />}
        </>
      )}

      {tab === 'billing' && (
        <>
          {/* Quotes and walk-arounds sent, what the customer approved, and adding it to the job – first, so it's seen before the bill. */}
          {can('walkarounds') && ['in_progress', 'waiting', 'completed'].includes(job.status) && (
            <p className="extra-work-link"><Link to={`/jobs/${job.id}/video?quote=1`}><Ico n={FilePlus} />Found extra work? Send a quote for approval</Link></p>
          )}
          <ApprovalList
            job={job}
            kinds={['quote', 'walkaround', 'completion']}
            onAddLines={(lines, walkId) =>
              update({
                lineItems: [...job.lineItems, ...lines], appliedWalkarounds: [...(job.appliedWalkarounds ?? []), walkId],
                approvedWork: { at: new Date().toISOString(), repairs: [...new Set(lines.map((l) => l.repair || l.description))].slice(0, 6) },
              })
            }
            refreshKey={sentCount}
            onApplyQuote={(w) => {
              // Keep only the repairs the customer approved, and note the declined ones on the job.
              const qo = quoteOutcome(w.decisions);
              const declinedRepairs = (w.content.repairs ?? []).filter((r) => qo?.items[r.id] === 'declined');
              const dropIds = new Set(declinedRepairs.flatMap((r) => r.lineIds));
              const when = new Date(w.responded_at!).toLocaleDateString('en-AU');
              const note = `Recommended but declined by customer on ${when}: ${declinedRepairs.map((r) => r.title).join(', ')}.`;
              const approvedRepairs = (w.content.repairs ?? []).filter((r) => qo?.items[r.id] !== 'declined').map((r) => r.title);
              const pw = preferredWhen(w.decisions);
              update({
                ...(pw && !job.scheduledStart ? { preferredDate: pw.date, preferredTime: pw.time } : {}),
                ...(qo?.outcome !== 'declined' ? { approvedWork: { at: w.responded_at!, repairs: approvedRepairs.length ? approvedRepairs : [w.content.title || 'the quote'] } } : {}),
                lineItems: job.lineItems.filter((l) => !dropIds.has(l.id)),
                workNotes: [job.workNotes.trim(), note].filter(Boolean).join('\n'),
                appliedWalkarounds: [...(job.appliedWalkarounds ?? []), w.id],
                status: job.status === 'quote' && qo?.outcome !== 'declined' ? 'scheduled' : job.status,
              });
            }}
          />
          <section className="card">
            <h2>Labour &amp; parts</h2>
            <PartsToAdd job={job} update={update} />
            {billableHours(job) > 0 && !job.lineItems.some((l) => l.timeLine) && (
              <button className="btn small" style={{ marginBottom: 8 }} onClick={() => update({ lineItems: [...job.lineItems, {
                id: uid(), type: 'labour', description: 'Labour', qty: billableHours(job), unitPrice: settings.labourRate, timeLine: true,
              }] })}><Ico n={Timer} />Add labour from clocked time ({billableHours(job)} h)</button>
            )}
            <LineItems items={job.lineItems} onChange={(lineItems) => update({ lineItems })}
              labourRate={settings.labourRate} gst={settings.gstRegistered} incGst={!!settings.pricesIncGst} />
            <PartsOrder job={job} settings={settings} update={update} compact />
            {isAdmin && <JobProfit job={job} update={update} />}
            {(job.scannedInvoices ?? []).map((si) => (
              <ScanInvoice key={si.id} gst={settings.gstRegistered} pending={si}
                onAdd={(lines) => update({ lineItems: [...job.lineItems, ...lines] })}
                onCost={isAdmin ? (c) => update({ partsCosts: [...(job.partsCosts ?? []), c] }) : undefined}
                onDismiss={() => update({ scannedInvoices: (job.scannedInvoices ?? []).filter((x) => x.id !== si.id) })} />
            ))}
            {(job.status !== 'paid' || isAdmin) && <ScanInvoice gst={settings.gstRegistered}
              onAdd={job.status !== 'paid' ? (lines) => update({ lineItems: [...job.lineItems, ...lines] }) : undefined}
              onCost={isAdmin ? (c) => update({ partsCosts: [...(job.partsCosts ?? []), c] }) : undefined} />}
          </section>
          <SplitJob job={job} update={update} />
          <div className="row wrap">
            <Link className="btn grow" to={`/jobs/${job.id}/quote`}><Ico n={FileText} />Quote</Link>
            <Link className="btn grow" to={`/jobs/${job.id}/invoice`}><Ico n={Receipt} />Invoice</Link>
          </div>
          {!['paid', 'quote', 'cancelled'].includes(job.status) && job.lineItems.length > 0 && (
            <TapToPay job={job} customer={customer} businessName={settings.businessName}
              onPaid={(paidAt) => update({ status: 'paid', paymentMethod: 'card', paidAt, invoicedAt: job.invoicedAt || paidAt })} />
          )}
          <JobCardPayment
            job={job}
            customer={customer}
            businessName={settings.businessName}
            onInvoiced={() => {
              if (!['invoiced', 'paid'].includes(job.status)) setStatus('invoiced');
            }}
            onPaid={(paidAt) => update({ status: 'paid', paymentMethod: 'card', paidAt, invoicedAt: job.invoicedAt || paidAt })}
          />
          {can('signoffs') ? (
            <SendSignoff job={job} customer={customer} vehicle={vehicle} onSent={() => setSentCount((n) => n + 1)} />
          ) : (
            <Upgrade feature="signoffs" what="Remote quote approval and sign-off" />
          )}
          {job.status === 'paid' && (
            <div className="grid two-up">
              <Field label="Payment method">
                <select value={job.paymentMethod ?? ''} onChange={(e) => update({ paymentMethod: e.target.value as PaymentMethod })}>
                  <option value="">—</option>
                  {Object.entries(PAYMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              {/* The day the money actually arrived (e.g. a bank transfer two days before the job was finished) –
                  so Reports and the bank statement match. */}
              <Field label="Paid on">
                <input type="date" value={job.paidAt ? dayKey(new Date(job.paidAt)) : ''} max={dayKey(new Date())}
                  onChange={(e) => {
                    if (!e.target.value) return;
                    const [y, m, d] = e.target.value.split('-').map(Number);
                    update({ paidAt: new Date(y, m - 1, d, 12).toISOString() });
                  }} />
              </Field>
            </div>
          )}
        </>
      )}

      {tab === 'photos' && (
        <>
          <section className="card">
            <h2>Photos</h2>
            <Photos jobId={job.id} />
          </section>
          <section className="card">
            <h2>Customer sign-off</h2>
            {signing ? (
              <>
                <Field label="Customer name">
                  <input value={job.signedName ?? customer?.name ?? ''} onChange={(e) => update({ signedName: e.target.value })} />
                </Field>
                <SignaturePad
                  onCancel={() => setSigning(false)}
                  onSave={(signature) => {
                    update({ signature, signedName: job.signedName || customer?.name || '', signedAt: new Date().toISOString() });
                    setSigning(false);
                  }}
                />
              </>
            ) : job.signature ? (
              <>
                <img className="sig-img" src={job.signature} alt="Customer signature" />
                <p className="muted small">Signed by {job.signedName} · {fmtDateTime(job.signedAt ?? '')}</p>
                <button className="btn ghost" onClick={() => update({ signature: '', signedName: '', signedAt: '' })}>Remove signature</button>
              </>
            ) : (
              <>
                <p className="muted small">Get the customer to sign to approve the quote or confirm the work is done.</p>
                <button className="btn primary" onClick={() => setSigning(true)}><Ico n={PenLine} />Get signature</button>
              </>
            )}
          </section>
        </>
      )}
    </>
  );
}
