import NumberInput from '../components/NumberInput';
import Ico from '../components/Ico';
import { Camera, FileText, Hourglass, Images, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useCloud } from '../cloud/CloudProvider';
import type { LineItem, PartsCost } from '../types';
import { fromShown, money, toShown, uid } from '../utils';
import { useSettings } from '../hooks';
import { aiAssist } from './ai';

type Read = {
  supplier: string; invoiceNumber: string; readable: boolean; note: string;
  lines: { description: string; partNumber: string; qty: number; unitCost: number; fee: boolean; litres?: number; rrp?: number }[];
};
/** A line; fluids (litres > 1) can be charged per litre instead of per bottle. qty/cost/sell are in the current unit. */
type Row = { on: boolean; description: string; qty: number; cost: number; sell: number; litres: number; perLitre: boolean; rrp?: number };
/** A supplier invoice a technician scanned on a job, waiting for the office to add it to the bill. */
export type ScannedInvoice = { id: string; at: string; by: string; supplier: string; invoiceNumber: string; note: string; rows: Row[] };

const MARKUP_KEY = 'spannr-parts-markup';
const savedMarkup = () => { try { return Number(localStorage.getItem(MARKUP_KEY)) || 30; } catch { return 30; } };
const PRICING_KEY = 'spannr-parts-pricing';
/** Charge the supplier's RRP when the invoice shows one (default), or always cost + markup. */
const savedPricing = (): 'rrp' | 'markup' => { try { return localStorage.getItem(PRICING_KEY) === 'markup' ? 'markup' : 'rrp'; } catch { return 'rrp'; } };
/** What to charge for one unit (ex GST): RRP if there is one and that's the choice, otherwise cost + markup. */
const priceFor = (r: Pick<Row, 'cost' | 'rrp'>, markup: number, pricing: 'rrp' | 'markup') =>
  round(pricing === 'rrp' && r.rrp ? r.rrp : r.cost * (1 + markup / 100));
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

/** A PDF as base64 (no shrinking). */
function readBase64(file: File): Promise<string> {
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] ?? '');
    r.onerror = () => fail(new Error("Couldn't open that file."));
    r.readAsDataURL(file);
  });
}

/** Billing tab: photograph the Repco / Burson invoice – the parts go on the job with your cost and markup. */
export default function ScanInvoice({ gst = true, onAdd, onCost, tech = false, onSend, pending, onDismiss }: {
  gst?: boolean;
  onAdd?: (lines: LineItem[]) => void;
  /** Just record what the parts cost (for profit) without adding them to the bill. */
  onCost?: (c: PartsCost) => void;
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
  const settings = useSettings();
  const inc = !!settings.pricesIncGst && settings.gstRegistered;
  const [pricing, setPricingState] = useState(savedPricing);
  const [read, setRead] = useState<Pick<Read, 'supplier' | 'invoiceNumber' | 'note'> | null>(pending ?? null);
  const [rows, setRows] = useState<Row[]>(() => (pending ? pending.rows.map((r) => ({ ...r, sell: priceFor(r, savedMarkup(), savedPricing()) })) : []));
  const [sent, setSent] = useState('');

  async function scan(file?: File) {
    if (!file) return;
    setErr('');
    setBusy(true);
    try {
      const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      if (pdf && file.size > 4_000_000) throw new Error('That PDF is too big (over 4 MB) – try a screenshot of it instead.');
      if (!pdf && !file.type.startsWith('image/')) throw new Error('Choose a photo or a PDF of the invoice.');
      const image = pdf ? await readBase64(file) : await shrink(file);
      const r = await aiAssist<Read>('invoice', businessId, { image, mediaType: pdf ? 'application/pdf' : 'image/jpeg' });
      if (!r.readable) throw new Error(r.note || "Couldn't read that invoice – try a clearer, closer photo.");
      setRead(r);
      setRows(r.lines.map((l) => ({
        on: !l.fee,
        description: [l.description, l.partNumber && !l.description.includes(l.partNumber) ? `(${l.partNumber})` : ''].filter(Boolean).join(' '),
        // Fluids are charged per litre: 1 × 5 L bottle at $156.20 → 5 L at $31.24 a litre.
        ...(() => {
          // From the AI, or worked out from the name ("5L", "5 Litre", "20LT").
          const named = Number((`${l.description} ${l.partNumber}`.match(/(\d+(?:\.\d+)?)\s*(?:l|lt|ltr|litres?|liters?)\b/i) ?? [])[1]) || 0;
          // Only fluids are sold by the litre – never filters, pads or other parts (even if a size got misread).
          const fluid = /\b(oil|coolant|fluid|atf|cvt|antifreeze|adblue|grease|lubricant|5w|0w|10w|15w|20w|75w|80w|85w)\b/i.test(l.description) && !/filter|cartridge|element|seal|plug|gasket|washer|pump|cap|cooler|sensor/i.test(l.description);
          const litres = !fluid ? 0 : l.litres && l.litres > 1 ? l.litres : named > 1 && named <= 210 ? named : 0;
          const qty = (l.qty || 1) * (litres || 1);
          const cost = round(l.unitCost / (litres || 1));
          // RRP is printed inc GST; job lines are ex GST.
          const rrp = l.rrp && l.rrp > 0 ? round(l.rrp / 1.1 / (litres || 1)) : 0;
          return { qty, cost, rrp, sell: priceFor({ cost, rrp }, markup, pricing), litres, perLitre: !!litres };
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
    setRows(rows.map((r) => ({ ...r, sell: priceFor(r, m, pricing) })));
  };
  const setPricing = (p: 'rrp' | 'markup') => {
    setPricingState(p);
    try { localStorage.setItem(PRICING_KEY, p); } catch { /* ignore */ }
    setRows(rows.map((r) => ({ ...r, sell: priceFor(r, markup, p) })));
  };
  /** Switch a line between per bottle and per litre (size from the invoice, or asked for). */
  const toPerLitre = (i: number, r: Row) => {
    const size = r.litres > 1 ? r.litres : Number(prompt('How many litres in one bottle?', '5')) || 0;
    if (size <= 1) return;
    setRow(i, { litres: size, perLitre: true, qty: round(r.qty * size), cost: round(r.cost / size), sell: round(r.sell / size), rrp: r.rrp ? round(r.rrp / size) : r.rrp });
  };
  const chosen = rows.filter((r) => r.on);
  const costTotal = chosen.reduce((s, r) => s + r.cost * r.qty, 0);
  const sellTotal = chosen.reduce((s, r) => s + r.sell * r.qty, 0);

  if (sent) return <p className="small"><Ico n={FileText} />{sent} <button className="link small" onClick={() => setSent('')}>Scan another</button></p>;

  if (!read) {
    return (
      <div className="scan-invoice">
        {busy ? <span className="btn disabled"><Ico n={Hourglass} />Reading the invoice…</span> : (
          <div className="scan-btns">
            <label className="btn">
              <Ico n={Camera} />Scan a parts invoice
              <input type="file" accept="image/*" capture="environment" hidden
                onChange={(e) => { void scan(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            <label className="btn">
              <Ico n={Images} />Photo or PDF
              <input type="file" accept="image/*,application/pdf,.pdf" hidden
                onChange={(e) => { void scan(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
          </div>
        )}
        <span className="small muted">{tech ? 'Take a photo of the Repco, Burson etc. receipt, or choose a saved photo or PDF – it goes to the office to add to the bill.' : onAdd ? 'Take a photo of the Repco, Burson etc. receipt, or choose a saved photo or emailed PDF – add the parts to the job, or just record what they cost for your profit.' : 'Take a photo of the Repco, Burson etc. receipt, or choose a saved photo or emailed PDF – records what the parts cost for your profit.'}</span>
        {err && <p className="error">{err}</p>}
      </div>
    );
  }

  return (
    <div className="scan-invoice card-inset">
      <div className="row between wrap">
        <strong><Ico n={FileText} />{read.supplier || 'Supplier invoice'}{read.invoiceNumber ? ` #${read.invoiceNumber}` : ''}
          {pending && <small className="muted" style={{ fontWeight: 400 }}> · scanned by {pending.by} {new Date(pending.at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}</small>}</strong>
        {!tech && !!onAdd && rows.some((r) => r.rrp) && (
          <div className="seg two scan-unit" style={{ width: '100%' }}>
            <button type="button" className={pricing === 'rrp' ? 'on solid' : ''} onClick={() => setPricing('rrp')}>Charge RRP</button>
            <button type="button" className={pricing === 'markup' ? 'on solid' : ''} onClick={() => setPricing('markup')}>Cost + {markup}%</button>
          </div>
        )}
        {!tech && !!onAdd && <label className="small">{rows.some((r) => r.rrp) && pricing === 'rrp' ? 'Markup (no RRP)' : 'Markup'} <input type="number" inputMode="numeric" className="unit-in" value={markup}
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
            {r.litres > 1 ? (
              <div className="seg two scan-unit">
                <button type="button" className={!r.perLitre ? 'on solid' : ''} onClick={() => r.perLitre && setRow(i, {
                  perLitre: false, qty: round(r.qty / r.litres), cost: round(r.cost * r.litres), sell: round(r.sell * r.litres), rrp: r.rrp ? round(r.rrp * r.litres) : r.rrp })}>Per bottle ({r.litres} L)</button>
                <button type="button" className={r.perLitre ? 'on solid' : ''} onClick={() => !r.perLitre && toPerLitre(i, r)}>Per litre</button>
              </div>
            ) : /filter|cartridge|element|pad|shoe|rotor|disc|seal|plug|gasket|washer|belt|bulb|wiper|battery/i.test(r.description) ? null : (
              <button type="button" className="link small" style={{ alignSelf: 'flex-start', padding: '4px 0' }} onClick={() => toPerLitre(i, r)}>Sold by the litre? Switch to per litre</button>
            )}
            <div className="scan-nums">
              <label><span>{r.perLitre ? 'Litres' : 'Qty'}</span>
                <NumberInput value={r.qty} onChange={(qty) => setRow(i, { qty })} /></label>
              {!tech && <label><span>Cost {r.perLitre ? '/ L' : 'each'}{inc ? ' inc GST' : ''}</span><output>{money(toShown(r.cost, inc))}{r.rrp ? <small className="muted">&nbsp;· RRP {money(r.rrp * 1.1)}</small> : null}</output></label>}
              {!tech && !!onAdd && <label><span>Charge {r.perLitre ? '/ L' : 'each'} ({inc ? 'inc' : 'ex'} GST)</span>
                <NumberInput step="0.01" value={toShown(r.sell, inc)} onChange={(n) => setRow(i, { sell: fromShown(n, inc) })} /></label>}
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
        {onAdd ? (<>
          {chosen.length} part{chosen.length === 1 ? '' : 's'}: cost {money(costTotal)}, charging {money(sellTotal)} ex GST
          {gst ? ` (${money(sellTotal * 1.1)} inc GST)` : ''} – profit {money(sellTotal - costTotal)}
        </>) : <>{chosen.length} part{chosen.length === 1 ? '' : 's'}: cost {money(costTotal)} ex GST{gst ? ` (${money(costTotal * 1.1)} inc GST)` : ''}. Untick anything that isn't for this job.</>}
      </p>
      <div className="row wrap">
        {onCost && (
          <button className={`btn grow${onAdd ? '' : ' primary'}`} disabled={!chosen.length} onClick={() => {
            onCost({ id: uid(), at: new Date().toISOString(), supplier: read.supplier || '', invoiceNumber: read.invoiceNumber || undefined, total: round(costTotal) });
            setRead(null); setRows([]); onDismiss?.();
          }}>Just record the cost ({money(toShown(costTotal, inc))})</button>
        )}
        {onAdd && <button className="btn primary grow" disabled={!chosen.length} onClick={() => {
          onAdd(chosen.map((r) => ({ id: uid(), type: 'part', description: r.perLitre && !/\b(per )?litre|\/ ?L\b/i.test(r.description) ? `${r.description} (per litre)` : r.description, qty: r.qty, unitPrice: r.sell, cost: r.cost })));
          setRead(null); setRows([]); onDismiss?.();
        }}>Add {chosen.length} to the job</button>}
        {pending
          ? <button className="btn ghost" onClick={() => confirm('Remove this scanned invoice without adding it?') && onDismiss?.()}>Remove</button>
          : <button className="btn ghost" onClick={() => { setRead(null); setRows([]); }}>Cancel</button>}
      </div>
      </>)}
    </div>
  );
}
