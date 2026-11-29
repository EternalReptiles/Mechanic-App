import { CapacitorUpdater } from '@capgo/capacitor-updater';
import { isNative } from './native';

declare const __BUILD_ID__: string;

/**
 * Live updates for the iPhone / Android app. On launch: tell the updater this version started fine
 * (otherwise it rolls back to the last good one), then check app.spannr.au for a newer build and
 * download it in the background. It's switched to the next time the app is closed and reopened,
 * so nobody is interrupted mid-job. Offline? Nothing happens – the app runs from the phone as usual.
 */
export async function liveUpdate() {
  if (!isNative) return;
  try {
    await CapacitorUpdater.notifyAppReady();
    if (!navigator.onLine) return;
    const r = await fetch('https://app.spannr.au/app-version.json', { cache: 'no-store' });
    if (!r.ok) return;
    const latest = (await r.json()) as { version?: string; url?: string };
    // Any different version (not "newer": a Mac with its clock off would make that unreliable).
    if (!latest.version || !latest.url || latest.version === __BUILD_ID__) return;
    const bundle = await CapacitorUpdater.download({ url: latest.url, version: latest.version });
    await CapacitorUpdater.next({ id: bundle.id });
  } catch (e) {
    console.warn('Live update check failed', e);
  }
}
