import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { catalogTotal } from '../components/CatalogPicker';
import { Empty, PageHeader } from '../components/ui';
import { db, removeRecords } from '../db';
import type { CatalogItem, LineItemType } from '../types';
import { money, uid } from '../utils';
import NumberInput from '../components/NumberInput';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useSettings } from '../hooks';

function Editor({ item, inc, onDone }: { item: CatalogItem; inc: boolean; onDone: () => void }) {
  const [c, setC] = useState(item);
  const setLine = (i: number, patch: Partial<CatalogItem['lines'][number]>) =>
    setC({ ...c, lines: c.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  /** Move a line up or down – it's added to jobs in this order. */
  const move = (i: number, dir: -1 | 1) => {
    const to = i + dir;
    if (to < 0 || to >= c.lines.length) return;
    const lines = [...c.lines];
    [lines[i], lines[to]] = [lines[to], lines[i]];
    setC({ ...c, lines });
  };

  return (
    <div className="card">
      <label className="field">
        <span>Name</span>
        <input autoFocus value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} placeholder="e.g. Logbook service – 4 cyl" />
      </label>
      {c.lines.map((l, i) => (
        <div key={i} className="line-item">
          <div className="row">
            <select value={l.type} onChange={(e) => setLine(i, { type: e.target.value as LineItemType })}>
              <option value="labour">Labour</option>
              <option value="part">Part</option>
              <option value="other">Other</option>
            </select>
            <input className="grow" value={l.description} placeholder="Description" onChange={(e) => setLine(i, { description: e.target.value })} />
          </div>
          <div className="row">
            <label className="mini">{l.type === 'labour' ? 'Hours' : 'Qty'}
              <NumberInput value={l.qty} onChange={(n) => setLine(i, { qty: n })} />
            </label>
            <label className="mini">{inc ? 'Unit price (inc GST)' : 'Unit price (ex GST)'}
              <NumberInput value={inc ? Math.round(l.unitPrice * 110) / 100 : l.unitPrice}
                onChange={(n) => setLine(i, { unitPrice: inc ? Math.round((n / 1.1) * 10000) / 10000 : n })} />
            </label>
            {c.lines.length > 1 && (
              <span className="line-move">
                <button className="icon-btn" aria-label="Move line up" disabled={i === 0} onClick={() => move(i, -1)}><ChevronUp className="ico" style={{ margin: 0 }} /></button>
                <button className="icon-btn" aria-label="Move line down" disabled={i === c.lines.length - 1} onClick={() => move(i, 1)}><ChevronDown className="ico" style={{ margin: 0 }} /></button>
              </span>
            )}
            <button className="icon-btn danger" aria-label="Remove line" onClick={() => setC({ ...c, lines: c.lines.filter((_, j) => j !== i) })}>✕</button>
          </div>
        </div>
      ))}
      <div className="row wrap">
        <button className="btn" onClick={() => setC({ ...c, lines: [...c.lines, { type: 'part', description: '', qty: 1, unitPrice: 0 }] })}>+ Line</button>
        <span className="grow" />
        <strong>{money(catalogTotal(c) * (inc ? 1.1 : 1))} {inc ? 'inc' : 'ex'} GST</strong>
      </div>
      <div className="row wrap" style={{ marginTop: 12 }}>
        <button className="btn primary" onClick={async () => {
          if (!c.name.trim()) return alert('Give it a name.');
          await db.catalog.put(c);
          onDone();
        }}>Save</button>
        <button className="btn ghost" onClick={onDone}>Cancel</button>
        <button className="btn danger" onClick={async () => {
          if (confirm(`Delete "${c.name}"?`)) { await removeRecords('catalog', [c.id]); onDone(); }
        }}>Delete</button>
      </div>
    </div>
  );
}

export default function PriceList() {
  const items = useLiveQuery(() => db.catalog.orderBy('name').toArray(), []) ?? [];
  const [editing, setEditing] = useState<CatalogItem | null>(null);
  const [q, setQ] = useState('');
  const settings = useSettings();
  const inc = !!settings.pricesIncGst && settings.gstRegistered;
  const list = items.filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <>
      <PageHeader back title="Price list" actions={
        <button className="btn primary" onClick={() => setEditing({ id: uid(), name: '', lines: [{ type: 'labour', description: 'Labour', qty: 1, unitPrice: settings.labourRate || 120 }] })}>+ Item</button>
      } />
      <p className="muted small">
        Save your common jobs and parts with prices, then add them to any job in one tap. A single item can include
        several lines — e.g. a service package with labour, oil and filter.
      </p>
      {editing && !items.some((i) => i.id === editing.id) && <Editor item={editing} inc={inc} onDone={() => setEditing(null)} />}
      <input className="search" type="search" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
      {list.map((i) =>
        editing?.id === i.id ? (
          <Editor key={i.id} item={i} inc={inc} onDone={() => setEditing(null)} />
        ) : (
          <button key={i.id} className="card as-button" onClick={() => setEditing(i)}>
            <span className="row between"><strong>{i.name}</strong><span>{money(catalogTotal(i) * (inc ? 1.1 : 1))}</span></span>
            {i.lines.length > 1 && <span className="muted small">{i.lines.map((l) => l.description).join(' · ')}</span>}
          </button>
        ),
      )}
      {!items.length && <Empty>Your price list is empty.</Empty>}
    </>
  );
}
