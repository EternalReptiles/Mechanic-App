import Ico from './Ico';
import { ChevronDown, ChevronUp, ClipboardList, Wrench } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db } from '../db';
import type { LineItem, LineItemType } from '../types';
import { money, totals, uid } from '../utils';
import CatalogPicker from './CatalogPicker';
import NumberInput from './NumberInput';

const TYPE_LABEL: Record<LineItemType, string> = { labour: 'Labour', part: 'Part', other: 'Other' };

export default function LineItems({
  items,
  onChange,
  labourRate,
  gst,
  incGst = false,
}: {
  /** Prices typed and shown including GST (only when registered for GST) */
  incGst?: boolean;
  items: LineItem[];
  onChange: (items: LineItem[]) => void;
  labourRate: number;
  gst: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const stock = useLiveQuery(() => db.stock.orderBy('name').toArray(), []) ?? [];
  const t = totals(items, gst);
  const inc = incGst && gst;

  async function saveToPriceList() {
    const name = prompt('Name for this price-list item (e.g. "Logbook service – V6")');
    if (!name) return;
    await db.catalog.add({ id: uid(), name, lines: items.map(({ id: _id, ...rest }) => rest) });
    alert(`Saved "${name}" to your price list.`);
  }
  const set = (id: string, patch: Partial<LineItem>) =>
    onChange(items.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  const add = (type: LineItemType) =>
    onChange([
      ...items,
      {
        id: uid(),
        type,
        description: type === 'labour' ? 'Labour' : '',
        qty: 1,
        unitPrice: type === 'labour' ? labourRate : 0,
      },
    ]);

  /** Move a line up or down – the quote and invoice print in this order. */
  const move = (idx: number, dir: -1 | 1) => {
    const to = idx + dir;
    if (to < 0 || to >= items.length) return;
    const next = [...items];
    [next[idx], next[to]] = [next[to], next[idx]];
    onChange(next);
  };

  const repairNames = [...new Set(items.map((i) => i.repair?.trim()).filter(Boolean))] as string[];

  return (
    <div className="line-items">
      <datalist id="repair-names">
        {repairNames.map((r) => <option key={r} value={r} />)}
      </datalist>
      {items.length > 2 && (
        <button className="btn ghost small add-jump" onClick={(e) =>
          (e.currentTarget.closest('.line-items')?.querySelector('.add-lines') as HTMLElement | null)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
          + Add items ↓
        </button>
      )}
      {items.map((i, idx) => (
        <div key={i.id} className="line-item">
          <div className="row">
            <select value={i.type} onChange={(e) => set(i.id, { type: e.target.value as LineItemType })}>
              {Object.entries(TYPE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <input
              className="grow"
              placeholder={i.type === 'part' ? 'Part name / number' : 'Description'}
              value={i.description}
              onChange={(e) => set(i.id, { description: e.target.value })}
            />
          </div>
          <div className="row">
            <label className="mini qty-col">
              {i.type === 'labour' ? 'Hours' : 'Qty'}
              <NumberInput value={i.qty} onChange={(n) => set(i.id, { qty: n })} />
            </label>
            <label className="mini">
              {inc ? 'Price inc GST' : 'Price ex GST'}
              <NumberInput value={inc ? Math.round(i.unitPrice * 110) / 100 : i.unitPrice}
                onChange={(n) => set(i.id, { unitPrice: inc ? Math.round((n / 1.1) * 10000) / 10000 : n })} />
            </label>
            <span className="line-total">{money(i.qty * i.unitPrice * (inc ? 1.1 : 1))}</span>
          </div>
          <div className="row line-actions">
            {items.length > 1 && (
              <span className="line-move">
                <button className="icon-btn" aria-label="Move line up" disabled={idx === 0} onClick={() => move(idx, -1)}><ChevronUp className="ico" style={{ margin: 0 }} /></button>
                <button className="icon-btn" aria-label="Move line down" disabled={idx === items.length - 1} onClick={() => move(idx, 1)}><ChevronDown className="ico" style={{ margin: 0 }} /></button>
              </span>
            )}
            <button className={`icon-btn${i.repair !== undefined ? ' on' : ''}`} aria-label="Group as a repair" title="Group as a repair (for customer approval)"
              onClick={() => set(i.id, { repair: i.repair === undefined ? '' : undefined })}><Ico n={Wrench} /></button>
            <button className="icon-btn danger" aria-label="Remove line"
              onClick={() => onChange(items.filter((x) => x.id !== i.id))}>✕</button>
          </div>
          {i.repair !== undefined && <label className="repair-tag">
            <span><Ico n={Wrench} />Repair</span>
            <input list="repair-names" placeholder="e.g. Front brakes (groups lines for customer approval)" value={i.repair ?? ''}
              onChange={(e) => set(i.id, { repair: e.target.value })} />
          </label>}
        </div>
      ))}

      {picking && (
        <CatalogPicker
          onClose={() => setPicking(false)}
          onPick={(c) => {
            // Lines from one price-list item form one repair the customer can approve or decline.
            onChange([...items, ...c.lines.map((l) => ({ ...l, id: uid(), repair: c.name }))]);
            setPicking(false);
          }}
        />
      )}
      <div className="row wrap add-lines">
        <button className="btn primary" onClick={() => setPicking(true)}><Ico n={ClipboardList} />Price list</button>
        <button className="btn" onClick={() => add('labour')}>+ Labour</button>
        {stock.length > 0 && (
          <select className="stock-pick" value="" aria-label="Add a part from stock" onChange={(e) => {
            const p = stock.find((x) => x.id === e.target.value);
            if (p) onChange([...items, { id: uid(), type: 'part', description: [p.name, p.partNumber && `(${p.partNumber})`].filter(Boolean).join(' '), qty: 1, unitPrice: p.price, stockId: p.id }]);
          }}>
            <option value="">From stock…</option>
            {stock.map((p) => <option key={p.id} value={p.id}>{p.name} – {p.onHand} on hand – ${p.price.toFixed(2)}</option>)}
          </select>
        )}
        <button className="btn" onClick={() => add('part')}>+ Part</button>
        <button className="btn" onClick={() => add('other')}>+ Other</button>
      </div>
      <div className="totals">
        <div><span>Subtotal</span><span>{money(t.subtotal)}</span></div>
        {gst && <div><span>GST (10%)</span><span>{money(t.gst)}</span></div>}
        <div className="grand"><span>Total</span><span>{money(t.total)}</span></div>
      </div>
      {items.length > 0 && (
        <button className="btn ghost small" onClick={saveToPriceList}>Save these items to price list</button>
      )}
    </div>
  );
}
