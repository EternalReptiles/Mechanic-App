import Ico from '../components/Ico';
import { Camera, FileText, Hourglass, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useCloud } from '../cloud/CloudProvider';
import type { LineItem } from '../types';
import { money, uid } from '../utils';
import { aiAssist } from './ai';

type Read = {
  supplier: string; invoiceNumber: string; readable: boolean; note: string;
  lines: { description: string; partNumber: string; qty: number; unitCost: number; fee: boolean; litres?: number }[];
};
/** A line; fluids (litres > 1) can be charged per litre instead of per bottle. qty/cost/sell are in the current unit. */
type Row = { on: boolean; description: string; qty: number; cost: number; sell: number; litres: number; perLitre: boolean };
/** A supplier invoice a technician scanned on a job, waiting for the office to add it to the bill. */
export type ScannedInvoice = { id: string; at: string; by: string; supplier: string; invoiceNumber: string; note: string; rows: Row[] };

const MARKUP_KEY = 'spannr-parts-markup';
const savedMarkup = () => { try { return Number(localStorage.getItem(MARKUP_KEY)) || 30; } catch { return 30; } };
const round = (n: number) => Math.round(n * 100) / 100;

/** Shrinks a photo to something quick to upload (long side 1600px, JPEG). */
async function shrink(file: File): Promise<string> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82).split(',')[1];
}

/** Billing tab: photograph the Repco / Burson invoice – the parts go on the job with your cost and markup. */
export default function ScanInvoice({ gst = true, onAdd, tech = false, onSend, pending, onDismiss }: {
  gst?: boolean;
  onAdd?: (lines: LineItem[]) => void;
  /** Technician app: no prices – the scan is sent to the office instead of going on the bill. */
  tech?: boolean;
  onSend?: (s: ScannedInvoice) => void;
  /** Office: a technician's scan to review and add. */
  pending?: ScannedInvoice;
  onDismiss?: () => void;
}) {
  const { businessId, userId, memberName } = useCloud();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [markup, setMarkup] = useState(savedMarkup);
  const [read, setRead] = useState<Pick<Read, 'supplier' | 'invoiceNumber' | 'note'> | null>(pending ?? null);
  const [rows, setRows] = useState<Row[]>(() => (pending ? pending.rows.map((r) => ({ ...r, sell: round(r.cost * (1 + savedMarkup() / 100)) })) : []));
  const [sent, setSent] = useState('');

  async function scan(file?: File) {
    if (!file) return;
    setErr('');
    setBusy(true);
    try {
      const image = await shrink(file);
      const r = await aiAssist<Read>('invoice', businessId, { image, mediaType: 'image/jpeg' });
      if (!r.readable) throw new Error(r.note || "Couldn't read that invoice – try a clearer, closer photo.");
      setRead(r);
      setRows(r.lines.map((l) => ({
        on: !l.fee,
        description: [l.description, l.partNumber && !l.description.includes(l.partNumber) ? `(${l.partNumber})` : ''].filter(Boolean).join(' '),
        // Fluids are charged per litre: 1 × 5 L bottle at $156.20 → 5 L at $31.24 a litre.
        ...(() => {
          // From the AI, or worked out from the name ("5L", "5 Litre", "20LT").
          const named = Number((`${l.description} ${l.partNumber}`.match(/(\d+(?:\.\d+)?)\s*(?:l|lt|ltr|litres?|liters?)\b/i) ?? [])[1]) || 0;
          const litres = l.litres && l.litres > 1 ? l.litres : named > 1 && named <= 210 ? named : 0;
          const qty = (l.qty || 1) * (litres || 1);
          const cost = round(l.unitCost / (litres || 1));
          return { qty, cost, sell: round(cost * (1 + markup / 100)), litres, perLitre: !!litres };
        })(),
      })));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const setRow = (i: number, p: Partial<Row>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...p } : r)));
  const applyMarkup = (m: number) => {
    setMarkup(m);
    try { localStorage.setItem(MARKUP_KEY, String(m)); } catch { /* ignore */ }
    setRows(rows.map((r) => ({ ...r, sell: round(r.cost * (1 + m / 100)) })));
  };
  const chosen = rows.filter((r) => r.on);
  const costTotal = chosen.reduce((s, r) => s + r.cost * r.qty, 0);
  const sellTotal = chosen.reduce((s, r) => s + r.sell * r.qty, 0);

  if (sent) return <p className="small"><Ico n={FileText} />{sent} <button className="link small" onClick={() => setSent('')}>Scan another</button></p>;

  if (!read) {
    return (
      <div className="scan-invoice">
        <label className={`btn${busy ? ' disabled' : ''}`}>
          {busy ? <><Ico n={Hourglass} />Reading the invoice…</> : <><Ico n={Camera} />Scan a parts invoice</>}
          <input type="file" accept="image/*" capture="environment" hidden disabled={busy}
            onChange={(e) => { void scan(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        <span className="small muted">{tech ? 'Photo of the Repco, Burson etc. receipt – it goes to the office to add to the bill.' : 'Photo of the Repco, Burson etc. receipt – the parts go on the job with your markup.'}</span>
        {err && <p className="error">{err}</p>}
      </div>
    );
  }

  return (
    <div className="scan-invoice card-inset">
      <div className="row between wrap">
        <strong><Ico n={FileText} />{read.supplier || 'Supplier invoice'}{read.invoiceNumber ? ` #${read.invoiceNumber}` : ''}
          {pending && <small className="muted" style={{ fontWeight: 400 }}> · scanned by {pending.by} {new Date(pending.at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}</small>}</strong>
        {!tech && <label className="small">Markup <input type="number" inputMode="numeric" className="unit-in" value={markup}
          onChange={(e) => applyMarkup(Number(e.target.value) || 0)} /> %</label>}
      </div>
      {read.note && <p className="small muted" style={{ margin: '4px 0' }}><Ico n={TriangleAlert} />{read.note}</p>}
      <div className="scan-rows">
        {rows.map((r, i) => (
          <div key={i} className={`scan-row${r.on ? '' : ' off'}`}>
            <div className="row" style={{ gap: 8, width: '100%' }}>
              <input type="checkbox" checked={r.on} aria-label="Add this line" onChange={(e) => setRow(i, { on: e.target.checked })} />
              <input className="grow" value={r.description} aria-label="Description" onChange={(e) => setRow(i, { description: e.target.value })} />
            </div>
            {r.litres > 1 && (
              <div className="seg two scan-unit">
                <button type="button" className={!r.perLitre ? 'on solid' : ''} onClick={() => r.perLitre && setRow(i, {
                  perLitre: false, qty: round(r.qty / r.litres), cost: round(r.cost * r.litres), sell: round(r.sell * r.litres) })}>Per bottle ({r.litres} L)</button>
                <button type="button" className={r.perLitre ? 'on solid' : ''} onClick={() => !r.perLitre && setRow(i, {
                  perLitre: true, qty: round(r.qty * r.litres), cost: round(r.cost / r.litres), sell: round(r.sell / r.litres) })}>Per litre</button>
              </div>
            )}
            <div className="scan-nums">
              <label><span>{r.perLitre ? 'Litres' : 'Qty'}</span>
                <input type="number" inputMode="decimal" step="any" value={r.qty} onChange={(e) => setRow(i, { qty: Number(e.target.value) || 0 })} /></label>
              {!tech && <label><span>Cost {r.perLitre ? '/ L' : 'each'}</span><output>{money(r.cost)}</output></label>}
              {!tech && <label><span>Charge {r.perLitre ? '/ L' : 'each'} (ex GST)</span>
                <input type="number" inputMode="decimal" step="0.01" value={r.sell} onChange={(e) => setRow(i, { sell: Number(e.target.value) || 0 })} /></label>}
            </div>
          </div>
        ))}
      </div>
      {tech ? (
        <div className="row wrap" style={{ marginTop: 8 }}>
          <button className="btn primary grow" disabled={!chosen.length} onClick={() => {
            onSend?.({ id: uid(), at: new Date().toISOString(), by: memberName(userId) || 'Technician', supplier: read.supplier, invoiceNumber: read.invoiceNumber, note: read.note, rows: chosen });
            setSent(`Sent ${chosen.length} part${chosen.length === 1 ? '' : 's'} from ${read.supplier || 'the invoice'} to the office.`);
            setRead(null); setRows([]);
          }}>Send {chosen.length} to the office</button>
          <button className="btn ghost" onClick={() => { setRead(null); setRows([]); }}>Cancel</button>
        </div>
      ) : (<>
      <p className="small" style={{ margin: '6px 0' }}>
        {chosen.length} part{chosen.length === 1 ? '' : 's'}: cost {money(costTotal)}, charging {money(sellTotal)} ex GST
        {gst ? ` (${money(sellTotal * 1.1)} inc GST)` : ''} – profit {money(sellTotal - costTotal)}
      </p>
      <div className="row wrap">
        <button className="btn primary grow" disabled={!chosen.length} onClick={() => {
          onAdd?.(chosen.map((r) => ({ id: uid(), type: 'part', description: r.perLitre && !/\b(per )?litre|\/ ?L\b/i.test(r.description) ? `${r.description} (per litre)` : r.description, qty: r.qty, unitPrice: r.sell, cost: r.cost })));
          setRead(null); setRows([]); onDismiss?.();
        }}>Add {chosen.length} to the job</button>
        {pending
          ? <button className="btn ghost" onClick={() => confirm('Remove this scanned invoice without adding it?') && onDismiss?.()}>Remove</button>
          : <button className="btn ghost" onClick={() => { setRead(null); setRows([]); }}>Cancel</button>}
      </div>
      </>)}
    </div>
  );
}
