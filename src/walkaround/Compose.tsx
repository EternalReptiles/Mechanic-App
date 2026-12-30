import type { LineItem } from '../types';
import Ico from '../components/Ico';
import { ClipboardList, FolderOpen, PenLine, Send, Video } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useCloud } from '../cloud/CloudProvider';
import { supabase } from '../cloud/supabase';
import CatalogPicker from '../components/CatalogPicker';
import { Field, PageHeader } from '../components/ui';
import { db } from '../db';
import { useSettings } from '../hooks';
import { firstName, fromShown, money, smsUrl, toShown, uid, vehicleLabel } from '../utils';
import { readingsText } from '../inspection';
import {
  fillTerms,
  fmtMB,
  itemTotal,
  MAX_VIDEO_BYTES,
  PRIORITY,
  shareLink,
  VIDEO_BUCKET,
  type Priority,
  type WalkContent,
  type WalkItem,
} from './model';
import VideoRecorder from './VideoRecorder';
import NumberInput from '../components/NumberInput';
import SendMessage from '../components/SendMessage';

export default function Compose() {
  const { id = '' } = useParams();
  // ?quote=1: extra work found on the job, sent as a quote to approve (a video is optional).
  const quoteMode = useSearchParams()[0].get('quote') === '1';
  const [showVideo, setShowVideo] = useState(!quoteMode);
  // From the AI 'Suggest quote': labour and parts per repair, already priced.
  const aiLines = (useLocation().state as { aiLines?: (Omit<LineItem, 'id'> & { repair: string })[] } | null)?.aiLines;
  const navigate = useNavigate();
  const settings = useSettings();
  const inc = !!settings.pricesIncGst && settings.gstRegistered;
  const { businessId, userId, email, memberName } = useCloud();
  const data = useLiveQuery(async () => {
    const job = await db.jobs.get(id);
    if (!job) return null;
    return {
      job,
      customer: job.customerId ? await db.customers.get(job.customerId) : undefined,
      vehicle: job.vehicleId ? await db.vehicles.get(job.vehicleId) : undefined,
    };
  }, [id]);

  const [video, setVideo] = useState<Blob | null>(null);
  const [recording, setRecording] = useState(false);
  const [items, setItems] = useState<WalkItem[] | null>(null);
  const [message, setMessage] = useState('');
  const [pickingFor, setPickingFor] = useState<string | null>(null);
  const [sending, setSending] = useState('');
  const [err, setErr] = useState('');
  const [sent, setSent] = useState<{ token: string } | null>(null);
  const videoSrc = useMemo(() => (video ? URL.createObjectURL(video) : ''), [video]);
  useEffect(() => () => void (videoSrc && URL.revokeObjectURL(videoSrc)), [videoSrc]);

  // Start from anything flagged in the inspection.
  useEffect(() => {
    if (!data || items) return;
    const flagged = (data.job.checklist ?? []).filter((c) => c.result === 'urgent' || c.result === 'attention');
    if (aiLines?.length) {
      const near = (a: string, b: string) => a.toLowerCase().includes(b.toLowerCase()) || b.toLowerCase().includes(a.toLowerCase());
      const repairs = [...new Set(aiLines.map((l) => l.repair))];
      const used = new Set<string>();
      const fromAi: WalkItem[] = repairs.map((rep) => {
        const f = flagged.find((c) => near(c.label, rep));
        if (f) used.add(f.id);
        const lines = aiLines.filter((l) => l.repair === rep).map(({ repair: _r, ...l }) => l);
        return { id: uid(), title: rep, note: f ? [readingsText(f), f.note].filter(Boolean).join(' – ') : '',
          priority: f?.result === 'urgent' ? 'urgent' : 'soon', lines, total: itemTotal(lines, settings.gstRegistered) };
      });
      const rest: WalkItem[] = flagged.filter((c) => !used.has(c.id)).map((c) => ({ id: uid(), title: c.label,
        note: [readingsText(c), c.note].filter(Boolean).join(' – '), priority: c.result === 'urgent' ? 'urgent' : 'soon', lines: [], total: 0 }));
      setItems([...fromAi, ...rest]);
    } else setItems(
      flagged.map((c) => ({
        id: uid(),
        title: c.label,
        note: [readingsText(c), c.note].filter(Boolean).join(' – '),
        priority: c.result === 'urgent' ? 'urgent' : 'soon',
        lines: [],
        total: 0,
      })),
    );
    const v = data.vehicle ? [data.vehicle.make, data.vehicle.model].filter(Boolean).join(' ') || data.vehicle.rego : 'car';
    setMessage(quoteMode
      ? `Hi ${firstName(data.customer?.name ?? '')}, while working on your ${v} we found some extra work. Here's a quote – tap Yes/No for each item, then sign:`
      : `Hi ${firstName(data.customer?.name ?? '')}, here's a video of your ${v}. Tap Yes/No for each item, then sign:`,
    );
  }, [data, items]);

  if (data === undefined || !items) return null;
  if (data === null) return <PageHeader back title="Job not found" />;
  const { job, customer, vehicle } = data;

  const setItem = (iid: string, patch: Partial<WalkItem>) =>
    setItems(items.map((i) => (i.id === iid ? { ...i, ...patch, total: itemTotal(patch.lines ?? i.lines, settings.gstRegistered) } : i)));

  function chooseFile(f?: File) {
    if (!f) return;
    if (f.size > MAX_VIDEO_BYTES)
      return setErr(`That video is ${fmtMB(f.size)} – the limit is 50 MB. Use "Record" in the app instead (it makes much smaller files) or pick a shorter clip.`);
    setErr('');
    setVideo(f);
  }

  async function send() {
    setErr('');
    if (!navigator.onLine) return setErr("You're offline. Sending needs signal – try again when you have reception.");
    if (!items!.length && !video) return setErr('Add a video or at least one item.');
    const unnamed = items!.find((i) => !i.title.trim());
    if (unnamed) return setErr('Every item needs a name.');
    if (video && video.size > MAX_VIDEO_BYTES) return setErr('The video is over 50 MB.');
    try {
      let video_path: string | null = null;
      if (video) {
        setSending(`Uploading video (${fmtMB(video.size)})…`);
        const type = (video.type || 'video/mp4').split(';')[0];
        const ext = type === 'video/webm' ? 'webm' : type === 'video/quicktime' ? 'mov' : 'mp4';
        video_path = `${businessId}/${crypto.randomUUID()}.${ext}`;
        const { error } = await supabase.storage.from(VIDEO_BUCKET).upload(video_path, video, { contentType: type });
        if (error) throw error;
      }
      setSending('Creating link…');
      const content: WalkContent = {
        business: {
          name: settings.businessName,
          phone: settings.phone,
          email: settings.email,
          logo: settings.logo,
          abn: settings.abn, brandColor: settings.brandColor,
        },
        customerName: customer?.name ?? '',
        vehicle: vehicleLabel(vehicle),
        message: message.trim(),
        gst: settings.gstRegistered,
        sentBy: memberName(userId) || email,
        items: items!.map((i) => ({ ...i, title: i.title.trim(), total: itemTotal(i.lines, settings.gstRegistered) })),
        terms: fillTerms(settings.terms, settings.businessName, settings.paymentTermsDays),
      };
      const { data: row, error } = await supabase
        .from('walkarounds')
        .insert({ business_id: businessId, job_id: job.id, video_path, content })
        .select('token')
        .single();
      if (error) throw error;
      setSent({ token: row.token as string });
    } catch (e) {
      setErr(`Couldn't send: ${(e as Error).message}`);
    } finally {
      setSending('');
    }
  }

  if (sent) {
    const link = shareLink(sent.token);
    const text = `${message.trim()}\n\n${link}`;
    const delivered = () => void supabase.from('walkarounds').update({ delivered_at: new Date().toISOString() }).eq('token', sent.token).is('delivered_at', null);
    return (
      <div className="content">
        <PageHeader title="Ready to send" />
        <div className="card">
          <p>Your walk-around is saved. Send this link to {customer?.name || 'the customer'}:</p>
          <p className="link-box">{link}</p>
          <SendMessage customer={customer} jobId={job.id} text={text} onSent={delivered}
            subject={`Your ${vehicleLabel(vehicle) || 'vehicle'} – video & quote from ${settings.businessName}`} />
          <button className="btn ghost small" style={{ marginTop: 8 }} onClick={() => navigator.clipboard?.writeText(link).then(() => { delivered(); alert('Link copied'); })}><Ico n={ClipboardList} />Copy link</button>
          <button className="btn block" style={{ marginTop: 8 }} onClick={() => { delivered(); navigate(`/v/${sent.token}?back=${encodeURIComponent(`/jobs/${job.id}`)}`); }}>
            <Ico n={PenLine} />Customer's here – sign on this phone
          </button>
          <p className="muted small">You'll see when they open it and when they sign, on the job's Inspection tab.</p>
        </div>
        <Link className="btn block" to={`/jobs/${job.id}?tab=inspection`}>Back to job</Link>
      </div>
    );
  }

  const grand = items.reduce((s, i) => s + i.total, 0);

  return (
    <div className="content">
      <PageHeader back title={quoteMode ? 'Quote extra work' : 'Video walk-around'} />
      <p className="muted small">
        Job #{job.number} · {customer?.name || 'No customer'} · {vehicleLabel(vehicle) || 'No vehicle'}
      </p>

      {quoteMode && <p className="small" style={{ marginTop: 0 }}>Work you found that wasn't approved before the job. Add a price to each item and send it – the customer says yes or no to each one, and what they approve can be added to this job.</p>}
      {!showVideo ? (
        <button className="btn block" onClick={() => setShowVideo(true)}><Ico n={Video} />Add a video (optional)</button>
      ) : (
      <section className="card">
        <h2>1. Video{quoteMode ? ' (optional)' : ''}</h2>
        {recording ? (
          <VideoRecorder onCancel={() => setRecording(false)} onDone={(b) => { setRecording(false); setVideo(b); }} />
        ) : video ? (
          <>
            <video className="wa-video" src={videoSrc} controls playsInline />
            <div className="row between small">
              <span className="muted">{fmtMB(video.size)}</span>
              <button className="btn ghost" onClick={() => setVideo(null)}>Remove / redo</button>
            </div>
          </>
        ) : (
          <div className="row wrap">
            <button className="btn primary grow big" onClick={() => setRecording(true)}><Ico n={Video} />Record</button>
            <label className="btn grow big">
              <Ico n={FolderOpen} />Choose a video
              <input type="file" accept="video/*" hidden onChange={(e) => { chooseFile(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
          </div>
        )}
      </section>
      )}

      <section className="card">
        <h2>2. What needs doing</h2>
        {!items.length && <p className="muted small">Add the work you recommend. Items flagged in the inspection appear here automatically.</p>}
        {items.map((i) => (
          <div key={i.id} className="wa-edit-item" style={{ borderLeftColor: PRIORITY[i.priority].color }}>
            <div className="row">
              <input className="grow" placeholder="e.g. Front brake pads" value={i.title} onChange={(e) => setItem(i.id, { title: e.target.value })} />
              <button className="icon-btn danger" aria-label="Remove item" onClick={() => setItems(items.filter((x) => x.id !== i.id))}>✕</button>
            </div>
            <div className="seg three">
              {(Object.keys(PRIORITY) as Priority[]).map((p) => (
                <button key={p} className={i.priority === p ? 'on' : ''}
                  style={i.priority === p ? { background: PRIORITY[p].color, borderColor: PRIORITY[p].color } : undefined}
                  onClick={() => setItem(i.id, { priority: p })}>{PRIORITY[p].label}</button>
              ))}
            </div>
            <input placeholder="Note for the customer (optional)" value={i.note} onChange={(e) => setItem(i.id, { note: e.target.value })} />
            {i.lines.map((l, n) => (
              <div key={n} className="row small">
                <input className="grow" value={l.description} onChange={(e) => setItem(i.id, { lines: i.lines.map((x, k) => (k === n ? { ...x, description: e.target.value } : x)) })} />
                <NumberInput className="qty" value={l.qty} aria-label="Qty"
                  onChange={(v) => setItem(i.id, { lines: i.lines.map((x, k) => (k === n ? { ...x, qty: v } : x)) })} />
                <NumberInput className="price" value={toShown(l.unitPrice, inc)} aria-label={inc ? 'Unit price inc GST' : 'Unit price ex GST'}
                  onChange={(v) => setItem(i.id, { lines: i.lines.map((x, k) => (k === n ? { ...x, unitPrice: fromShown(v, inc) } : x)) })} />
                <button className="icon-btn danger" aria-label="Remove price line" onClick={() => setItem(i.id, { lines: i.lines.filter((_, k) => k !== n) })}>✕</button>
              </div>
            ))}
            <div className="row wrap between">
              <div className="row">
                <button className="btn small" onClick={() => setPickingFor(i.id)}><Ico n={ClipboardList} />Price list</button>
                <button className="btn small" onClick={() => setItem(i.id, { lines: [...i.lines, { type: 'part', description: i.title || 'Parts & labour', qty: 1, unitPrice: 0 }] })}>+ Price</button>
              </div>
              <strong>{money(i.total)}{settings.gstRegistered ? ' inc GST' : ''}</strong>
            </div>
          </div>
        ))}
        <button className="btn" onClick={() => setItems([...items, { id: uid(), title: '', note: '', priority: 'soon', lines: [], total: 0 }])}>+ Add item</button>
        {items.length > 0 && <p className="right"><strong>If they approve everything: {money(grand)}</strong></p>}
      </section>

      <section className="card">
        <h2>3. Message</h2>
        <Field label="Shown at the top of their page and in the text">
          <textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
        </Field>
      </section>

      {pickingFor && (
        <CatalogPicker
          onClose={() => setPickingFor(null)}
          onPick={(c) => {
            const it = items.find((x) => x.id === pickingFor)!;
            setItem(pickingFor, { lines: [...it.lines, ...c.lines], title: it.title || c.name });
            setPickingFor(null);
          }}
        />
      )}

      {err && <p className="error">{err}</p>}
      <button className="btn primary block big" disabled={!!sending} onClick={send}>
        {sending || <><Ico n={Send} />Send to customer</>}
      </button>
    </div>
  );
}
