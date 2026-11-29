import type { CapacitorConfig } from '@capacitor/cli';

// The iPhone / Android app: the same Spannr app (built into dist/), packaged with native extras like Tap to Pay.
const config: CapacitorConfig = {
  appId: 'au.spannr.app',
  appName: 'Spannr',
  webDir: 'dist',
  backgroundColor: '#0f172a',
  ios: {
    contentInset: 'never',
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    // Live updates: the app checks app.spannr.au itself (src/liveUpdate.ts), no Capgo cloud.
    // statsUrl/updateUrl/channelUrl '' = nothing is sent to Capgo's servers (they're on by default).
    CapacitorUpdater: { autoUpdate: false, appReadyTimeout: 15000, statsUrl: '', updateUrl: '', channelUrl: '' },
  },
};

export default config;
