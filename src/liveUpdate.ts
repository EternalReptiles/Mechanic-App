import { CapacitorUpdater } from '@capgo/capacitor-updater';
import { isNative } from './native';

declare const __BUILD_ID__: string;
const STATUS_KEY = 'spannr-update-status';

export type UpdateStatus = { at: string; result: string };
const note = (result: string) => {
  try { localStorage.setItem(STATUS_KEY, JSON.stringify({ at: new Date().toISOString(), result })); } catch { /* ignore */ }
};
export const lastUpdateStatus = (): UpdateStatus | null => {
  try { return JSON.parse(localStorage.getItem(STATUS_KEY) ?? 'null'); } catch { return null; }
};

/** The version this copy of the app is running (the built-in one, or a downloaded live update). */
export async function runningVersion(): Promise<string> {
  if (!isNative) return __BUILD_ID__;
  try {
    const c = await CapacitorUpdater.current();
    return c.bundle.id === 'builtin' ? `${__BUILD_ID__} (built in)` : c.bundle.version;
  } catch { return __BUILD_ID__; }
}

/**
 * Live updates for the iPhone / Android app. On launch: tell the updater this version started fine
 * (otherwise it rolls back to the last good one), then check app.spannr.au for a different build and
 * download it in the background. It's switched to the next time the app goes to the background or is
 * reopened, so nobody is interrupted mid-job. `now` (the Settings button) switches straight away.
 */
export async function liveUpdate(now = false): Promise<string> {
  if (!isNative) return 'Only for the phone app.';
  try {
    await CapacitorUpdater.notifyAppReady();
    if (!navigator.onLine) { note('Offline – will check next time'); return 'No signal – try again with signal.'; }
    const r = await fetch(`https://app.spannr.au/app-version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(`version check HTTP ${r.status}`);
    const latest = (await r.json()) as { version?: string; url?: string; checksum?: string };
    // Any different version (not "newer": a Mac with its clock off would make that unreliable).
    if (!latest.version || !latest.url || latest.version === __BUILD_ID__) { note(`Up to date (${__BUILD_ID__})`); return 'You have the latest version.'; }
    const bundle = await CapacitorUpdater.download({ url: latest.url, version: latest.version, checksum: latest.checksum });
    if (now) { note(`Installing ${latest.version}`); await CapacitorUpdater.set({ id: bundle.id }); return 'Updating…'; }
    await CapacitorUpdater.next({ id: bundle.id });
    note(`Downloaded ${latest.version} – used next time the app opens`);
    return `Downloaded ${latest.version}.`;
  } catch (e) {
    const msg = (e as Error)?.message || String(e);
    note(`Failed: ${msg}`);
    return `Update failed: ${msg}`;
  }
}
