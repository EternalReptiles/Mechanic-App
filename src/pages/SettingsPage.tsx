import ContactlessIcon from '../payments/ContactlessIcon';
import type { ReactNode } from 'react';
import { BarChart3, ShoppingCart, BookUser, Building2, CalendarCheck, CircleHelp, ClipboardList, CreditCard, Crown, Download, Eye, FileText, Gift, Landmark, ListChecks, MessageSquare, Package, Receipt, Save, ShieldCheck, Timer, UserCog, Users, Wrench } from 'lucide-react';
import { lastUpdateStatus, liveUpdate, runningVersion } from '../liveUpdate';
import { isNative } from '../native';
import InstallApp from '../components/InstallApp';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useCloud } from '../cloud/CloudProvider';
import SyncBadge from '../cloud/SyncBadge';
import AutoMessages from '../components/AutoMessages';
import Upgrade from '../components/Upgrade';
import { planLabel } from '../plans';
import { startTechPreview } from '../tech/preview';
import { brandColor, onBrand } from '../brand';
import { Field, PageHeader } from '../components/ui';
import { useAutosave } from '../hooks';
import { db, DEFAULT_TERMS, exportBackup, getSettings, importBackup, WORKSHOP_TERMS_EXTRA } from '../db';
import type { Settings } from '../types';
import NumberInput from '../components/NumberInput';
import CloseAccount from './CloseAccount';
import { supabase } from '../cloud/supabase';
import { TAP_TO_PAY_NAME, tapToPayAvailable } from '../payments/terminal';
import AddressInput from '../components/AddressInput';

declare const __BUILD_ID__: string;

export default function SettingsPage() {
  const [s, setS] = useState<Settings | null>(null);
  const [msg, setMsg] = useState('');
  const cloud = useCloud();
  const [params] = useSearchParams();
  const [isAdminOfSpannr, setIsAdminOfSpannr] = useState(false);
  useEffect(() => {
    if (navigator.onLine) void supabase.rpc('is_spannr_admin').then(({ data }) => setIsAdminOfSpannr(data === true));
  }, []);

  useEffect(() => {
    getSettings().then(setS);
  }, []);

  useAutosave(s, (x) => db.settings.put(x));

  if (!s) return null;

  const text = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setS({ ...s, [k]: e.target.value });
  const num = (k: keyof Settings) => (n: number) => setS({ ...s, [k]: n });

  function onLogo(file?: File) {
    if (!file) return;
    const r = new FileReader();
    r.onload = () => void trimLogo(r.result as string).then((logo) => setS({ ...s!, logo }));
    r.readAsDataURL(file);
  }

  async function backup() {
    const blob = await exportBackup();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `spannr-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    setMsg('Backup downloaded.');
  }

  async function restore(file?: File) {
    if (!file) return;
    if (!confirm('Restoring replaces ALL data on this device with the backup. Continue?')) return;
    try {
      await importBackup(file);
      setMsg('Backup restored. Reopen Settings to see restored settings.');
    } catch (e) {
      setMsg(`Restore failed: ${(e as Error).message}`);
    }
  }

  const sec = params.get('s');
  const show = (k: string) => sec === k;
  const TITLES: Record<string, string> = {
    business: 'Business details', pricing: 'Pricing & invoicing', messages: 'Automatic messages',
    inspections: 'Inspections & reminders', bank: 'Bank details', backup: 'Backup', account: 'Account',
  };
  const Row = ({ to, icon, label, hint }: { to: string; icon: ReactNode; label: string; hint?: string }) => (
    <Link to={to} className="set-row"><span className="set-ico">{icon}</span><span className="set-text"><span>{label}</span>{hint && <small>{hint}</small>}</span><span className="set-chev">›</span></Link>
  );

  if (!sec)
    return (
      <>
        <PageHeader title="Settings" />
        <div className="set-account">
          <div>
            <strong>{cloud.businessName}</strong>
            <div className="small muted">{cloud.email} · {cloud.role === 'tech' ? 'Technician' : cloud.role === 'admin' ? 'Admin' : 'Owner'}</div>
          </div>
          <SyncBadge />
        </div>

        {cloud.isAdmin && (
          <div className="set-group">
            <h3>Business</h3>
            <Row to="?s=business" icon={<Building2 />} label="Business details" hint="Name, ABN, logo, colours" />
            <Row to="?s=pricing" icon={<Receipt />} label="Pricing & invoicing" hint="Labour rate, GST, terms" />
            <Row to="/settings/price-list" icon={<ClipboardList />} label="Price list" />
            <Row to="?s=bank" icon={<Landmark />} label="Bank details" />
            <Row to="/settings/suppliers" icon={<ShoppingCart />} label="Parts suppliers" hint="Repco Navigator Pro, Burson EzyParts links" />
            <Row to="/stock" icon={<Package />} label="Stock & orders" hint="Parts on hand, purchase orders" />
            <Row to="/statements" icon={<BookUser />} label="Account customers" hint="Fleet & business customers, monthly statements" />
            <Row to="/settings/import" icon={<Download />} label="Import from ServiceM8" hint="Customers, jobs and vehicles" />
            <Row to="/reports" icon={<BarChart3 />} label="Reports" hint="Takings, money owed, top customers" />
            <Row to="/timesheets" icon={<Timer />} label="Timesheets" hint="Hours clocked on jobs" />
          </div>
        )}
        {!cloud.isAdmin && (
          <div className="set-group"><Row to="/settings/price-list" icon={<ClipboardList />} label="Price list" /><Row to="/timesheets" icon={<Timer />} label="My hours" /></div>
        )}

        {cloud.isAdmin && (
          <div className="set-group">
            <h3>Customers</h3>
            <Row to="?s=messages" icon={<MessageSquare />} label="Automatic messages" hint="Confirmations, reminders, unpaid invoices" />
            <Row to="/settings/booking" icon={<CalendarCheck />} label="Online booking" />
            <Row to="?s=inspections" icon={<Wrench />} label="Inspections & service reminders" />
            <Row to="/settings/checklists" icon={<ListChecks />} label="Job checklists" />
            <Row to="/settings/work-notes" icon={<FileText />} label="Work done templates" hint="Your usual wording for each kind of job" />
          </div>
        )}

        <div className="set-group">
          <h3>Payments</h3>
          <Row to="/settings/payments" icon={<CreditCard />} label="Card payments" />
          {tapToPayAvailable && <Row to="/settings/tap-to-pay" icon={<ContactlessIcon size={20} />} label={TAP_TO_PAY_NAME} />}
          <Row to="/settings/billing" icon={<Crown />} label="Plan & billing" hint={planLabel(cloud.plan)} />
        </div>

        <div className="set-group">
          <h3>Team & app</h3>
          <Row to="/settings/team" icon={<Users />} label="Team" />
          {cloud.isAdmin && <button className="set-row" onClick={startTechPreview}><span className="set-ico"><Eye /></span><span className="set-text"><span>Preview technician app</span></span><span className="set-chev">›</span></button>}
          <Row to="?s=backup" icon={<Save />} label="Backup" />
          {isAdminOfSpannr && <Row to="/admin" icon={<ShieldCheck />} label="Spannr admin" />}
          {cloud.isAdmin && <Row to="/settings/refer" icon={<Gift />} label="Refer a mechanic" hint="Give a month, get a month" />}
          <Row to="/settings/help" icon={<CircleHelp />} label="Help & support" hint="Quick answers, email us" />
          <Row to="?s=account" icon={<UserCog />} label="Account" hint="Sign out, close account" />
        </div>

        {/* Only shows in a browser where Spannr isn't installed yet (never inside the iPhone app). */}
        <InstallApp />
        <AppVersion />
      </>
    );

  return (
    <>
      <PageHeader back title={TITLES[sec] ?? 'Settings'} />
      {!cloud.isAdmin && ['business', 'pricing', 'messages', 'inspections', 'bank'].includes(sec) && (
        <p className="muted small">Business settings can be changed by the owner or an admin.</p>
      )}
      {show('account') && (
        <section className="card">
          <p className="small" style={{ marginTop: 0 }}>
            <strong>{cloud.businessName}</strong><br />
            {cloud.email} · {cloud.role === 'tech' ? 'Technician' : cloud.role === 'admin' ? 'Admin' : 'Owner'}
          </p>
          <SyncBadge detailed />
          <button className="btn block" style={{ marginTop: 12 }} onClick={() => void cloud.signOut()}>Sign out</button>
        </section>
      )}
      {cloud.isAdmin && (<>
      {show('business') && <section className="card grid">
        <Field label="Business name" wide><input value={s.businessName} onChange={text('businessName')} /></Field>
        <Field label="ABN"><input inputMode="numeric" value={s.abn} onChange={text('abn')} /></Field>
        <Field label="Phone"><input type="tel" value={s.phone} onChange={text('phone')} /></Field>
        <Field label="Email"><input type="email" value={s.email} onChange={text('email')} /></Field>
        <Field label="Website"><input value={s.website} onChange={text('website')} /></Field>
        <Field label="Address" wide><AddressInput value={s.address} onChange={(address) => setS({ ...s, address })} /></Field>
        <Field label="How you work" wide>
          <select value={s.businessType} onChange={(e) => setS({ ...s, businessType: e.target.value as Settings['businessType'] })}>
            <option value="mobile">Mobile – I go to the customer</option>
            <option value="workshop">Workshop – customers bring the car in</option>
            <option value="both">Both</option>
          </select>
        </Field>
        <div className="field wide">
          <span>Logo (shown on quotes &amp; invoices)</span>
          <div className="row">
            {s.logo && <img src={s.logo} alt="Logo" className="logo-preview" />}
            <label className="btn">
              {s.logo ? 'Change logo' : 'Upload logo'}
              <input type="file" accept="image/*" hidden onChange={(e) => onLogo(e.target.files?.[0])} />
            </label>
            {s.logo && <button className="btn ghost" onClick={() => setS({ ...s, logo: '' })}>Remove</button>}
          </div>
        </div>
        <div className="field wide">
          <span>Brand colour (quotes, invoices, customer pages and Stripe invoices)</span>
          <div className="row">
            <input type="color" className="color-input" value={brandColor(s.brandColor)} onChange={(e) => setS({ ...s, brandColor: e.target.value })} />
            <span className="brand-swatch" style={{ background: brandColor(s.brandColor), color: onBrand(brandColor(s.brandColor)) }}>Sample button</span>
            {s.brandColor && <button className="btn ghost" onClick={() => setS({ ...s, brandColor: undefined })}>Reset</button>}
          </div>
        </div>
      </section>}

      {show('pricing') && <section className="card grid">
        {s.gstRegistered && s.pricesIncGst ? (
          <Field label="Default labour rate per hour (inc GST)">
            <NumberInput inputMode="decimal" value={Math.round(s.labourRate * 110) / 100}
              onChange={(n) => setS({ ...s, labourRate: Math.round((n / 1.1) * 10000) / 10000 })} />
          </Field>
        ) : (
          <Field label="Default labour rate per hour (ex GST)"><NumberInput inputMode="decimal" value={s.labourRate} onChange={num('labourRate')} /></Field>
        )}
        <Field label="Payment terms (days)"><NumberInput inputMode="numeric" value={s.paymentTermsDays} onChange={num('paymentTermsDays')} /></Field>
        <Field label="Job / invoice numbers start from"><NumberInput inputMode="numeric" value={s.nextJobNumber} onChange={num('nextJobNumber')} /></Field>
        <label className="field checkbox">
          <input type="checkbox" checked={s.gstRegistered} onChange={(e) => setS({ ...s, gstRegistered: e.target.checked })} />
          <span>Registered for GST (add 10%)</span>
        </label>
        {s.gstRegistered && (
          <label className="field checkbox">
            <input type="checkbox" checked={!!s.pricesIncGst} onChange={(e) => setS({ ...s, pricesIncGst: e.target.checked })} />
            <span>Type job prices including GST (Spannr works out the GST)</span>
          </label>
        )}
        <Field label="Terms & conditions (customers agree to these when they sign)" wide>
          <textarea rows={10} value={s.terms} onChange={text('terms')} />
        </Field>
        <p className="wide muted small" style={{ margin: 0 }}>
          One term per line; start a line with a heading and a colon, e.g. "Payment: …". Placeholders: {'{business} {days}'} (payment terms).
          Have a lawyer check these before relying on them.{' '}
          <button className="link" onClick={() => setS({ ...s, terms: DEFAULT_TERMS + (s.businessType === 'mobile' ? '' : WORKSHOP_TERMS_EXTRA) })}>Reset to default</button>
        </p>
        <Field label="Invoice footer" wide><textarea rows={2} value={s.invoiceFooter} onChange={text('invoiceFooter')} /></Field>
        <Field label="Quote footer" wide><textarea rows={2} value={s.quoteFooter} onChange={text('quoteFooter')} /></Field>
      </section>}


      {show('messages') && (cloud.can('autoMessages') ? <AutoMessages s={s} onChange={setS} /> : <Upgrade feature="autoMessages" what="Automatic booking messages" />)}

      {show('inspections') && <section className="card grid">
        <Field label="Service interval (months)"><NumberInput inputMode="numeric" value={s.serviceIntervalMonths} onChange={num('serviceIntervalMonths')} /></Field>
        <Field label="Service interval (km)"><NumberInput inputMode="numeric" value={s.serviceIntervalKm} onChange={num('serviceIntervalKm')} /></Field>
        <Field label="Service reminder text message" wide>
          <textarea rows={3} value={s.reminderMessage} onChange={text('reminderMessage')} />
        </Field>
        <p className="wide muted small" style={{ margin: 0 }}>Placeholders: {'{name} {business} {vehicle} {rego} {date}'}</p>
        {s.businessType !== 'mobile' && (
          <Field label={"\"Car's ready\" text message"} wide>
            <textarea rows={2} value={s.readyMessage} onChange={text('readyMessage')} />
          </Field>
        )}
        <p className="wide small" style={{ margin: 0 }}>
          The vehicle inspection list (battery test, pad / rotor / tyre measurements…) is edited in{' '}
          <Link to="/settings/checklists">Job checklists</Link>.
        </p>
      </section>}

      {show('bank') && <section className="card grid">
        <Field label="Bank"><input value={s.bankName} onChange={text('bankName')} /></Field>
        <Field label="Account name"><input value={s.accountName} onChange={text('accountName')} /></Field>
        <Field label="BSB"><input inputMode="numeric" value={s.bsb} onChange={text('bsb')} /></Field>
        <Field label="Account number"><input inputMode="numeric" value={s.accountNumber} onChange={text('accountNumber')} /></Field>
        <label className="field checkbox wide">
          <input type="checkbox" checked={!!s.preferBankTransfer} onChange={(e) => setS({ ...s, preferBankTransfer: e.target.checked })} />
          <span>I prefer bank transfer – show my bank details first on invoices (card payment becomes the backup)</span>
        </label>
      </section>}

      </>)}

      {show('backup') && <section className="card">
        <p className="muted small">
          Your data is saved to the cloud automatically and syncs to every device you sign in on. You can also download a copy at any time.
        </p>
        <div className="row wrap">
          <button className="btn primary" onClick={backup}>Download backup</button>
          <label className="btn">
            Restore from backup
            <input type="file" accept="application/json,.json" hidden onChange={(e) => { restore(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
        </div>
        {msg && <p className="small">{msg}</p>}
      </section>}

      {show('account') && <CloseAccount />}
    </>
  );
}

/** Bottom of Settings: which version is running, and (in the phone app) a manual update check. */
function AppVersion() {
  const [running, setRunning] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void runningVersion().then(setRunning); }, []);
  const last = lastUpdateStatus();
  const nice = (v: string) => (/^\d{14}/.test(v) ? `${v.slice(6, 8)}/${v.slice(4, 6)} ${v.slice(8, 10)}:${v.slice(10, 12)} UTC${v.slice(14)}` : v);
  return (
    <div className="small muted" style={{ textAlign: 'center', marginTop: 24 }}>
      <div>Spannr version {nice(running || __BUILD_ID__)}{isNative ? '' : ' · web version'}</div>
      {!isNative && (
        <button className="link small" disabled={busy} onClick={async () => {
          setBusy(true);
          // Fetch the newest version and reload into it.
          try { await (await navigator.serviceWorker?.getRegistration())?.update(); } catch { /* offline */ }
          window.location.reload();
        }}>{busy ? 'Updating…' : 'Check for updates now'}</button>
      )}
      {isNative && (
        <>
          {last && <div>Last update check {new Date(last.at).toLocaleString('en-AU')}: {last.result}</div>}
          <button className="link small" disabled={busy} onClick={async () => { setBusy(true); setMsg(await liveUpdate(true)); setBusy(false); }}>
            {busy ? 'Checking…' : 'Check for updates now'}
          </button>
          {msg && <div>{msg}</div>}
        </>
      )}
    </div>
  );
}

/**
 * Crops the empty (transparent or white) margins off a logo and keeps it a sensible size, so it prints
 * big on invoices instead of a small mark in the middle of a large square.
 */
async function trimLogo(dataUrl: string): Promise<string> {
  try {
    const img = new Image();
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = dataUrl; });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const k = (y * width + x) * 4;
      const empty = data[k + 3] < 12 || (data[k] > 245 && data[k + 1] > 245 && data[k + 2] > 245);
      if (!empty) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < 0) return dataUrl;
    const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.02);
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(width - 1, x1 + pad); y1 = Math.min(height - 1, y1 + pad);
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const scale = Math.min(1, 800 / Math.max(w, h));
    const out = document.createElement('canvas');
    out.width = Math.round(w * scale); out.height = Math.round(h * scale);
    out.getContext('2d')!.drawImage(c, x0, y0, w, h, 0, 0, out.width, out.height);
    return out.toDataURL('image/png');
  } catch {
    return dataUrl;
  }
}
