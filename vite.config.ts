import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { zipSync } from 'fflate';
import { createHash } from 'node:crypto';

// Every build gets an id. The phone app compares it with app-version.json on app.spannr.au and,
// if it's older, downloads app-bundle.zip in the background (live updates – no rebuild in Xcode).
const BUILD_ID = process.env.BUILD_ID || new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);

function phoneAppBundle(): Plugin {
  let outDir = 'dist';
  return {
    name: 'spannr-phone-app-bundle',
    apply: 'build',
    enforce: 'post',
    configResolved(c) { outDir = c.build.outDir; },
    closeBundle() {
      const skip = (p: string) => /^(landing\/|sw\.js|workbox-|app-bundle\.zip|app-version\.json)/.test(p);
      const files: Record<string, Uint8Array> = {};
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const full = join(dir, name);
          const rel = relative(outDir, full).split('\\').join('/');
          if (skip(rel)) continue;
          if (statSync(full).isDirectory()) walk(full);
          else files[rel] = readFileSync(full);
        }
      };
      walk(outDir);
      const zip = zipSync(files, { level: 9 });
      writeFileSync(join(outDir, 'app-bundle.zip'), zip);
      // The phone checks the download against this SHA-256 before installing it.
      const checksum = createHash('sha256').update(zip).digest('hex');
      writeFileSync(join(outDir, 'app-version.json'), JSON.stringify({ version: BUILD_ID, url: `https://app.spannr.au/app-bundle.zip?v=${BUILD_ID}`, checksum }));
    },
  };
}

export default defineConfig({
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'favicon-32.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'Spannr',
        short_name: 'Spannr',
        description: 'Jobs, quotes, customer sign-offs and invoices for mechanics',
        theme_color: '#0f172a',
        background_color: '#f1f5f9',
        display: 'standalone',
        start_url: '/?app=1',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
    }),
    phoneAppBundle(),
  ],
});
