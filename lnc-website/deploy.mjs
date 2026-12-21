// Publish the website to Cloudflare.
//   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node deploy.mjs
// 1. Uploads every file in ./site to the "lnc-website-site" key-value store (and removes old ones).
// 2. Deploys worker.js with that store bound as SITE.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const token = process.env.CLOUDFLARE_API_TOKEN;
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!token || !account) throw new Error('Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.');
const NAMESPACE = 'lnc-website-site';
const api = `https://api.cloudflare.com/client/v4/accounts/${account}/storage/kv/namespaces`;

async function cf(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init.headers },
  });
  const data = await res.json();
  if (!data.success) throw new Error(`${init.method || 'GET'} ${url}: ${JSON.stringify(data.errors)}`);
  return data;
}

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

// 1. Key-value store
const list = await cf(`${api}?per_page=100`);
let ns = list.result.find((n) => n.title === NAMESPACE);
if (!ns) ns = (await cf(api, { method: 'POST', body: JSON.stringify({ title: NAMESPACE }) })).result;

const siteDir = join(here, 'site');
const entries = files(siteDir).map((p) => ({
  key: '/' + relative(siteDir, p).split(sep).join('/'),
  value: readFileSync(p).toString('base64'),
  base64: true,
}));
for (let i = 0; i < entries.length; i += 50) {
  await cf(`${api}/${ns.id}/bulk`, { method: 'PUT', body: JSON.stringify(entries.slice(i, i + 50)) });
}
const keep = new Set(entries.map((e) => e.key));
const existing = (await cf(`${api}/${ns.id}/keys?limit=1000`)).result.map((k) => k.name);
const stale = existing.filter((k) => !keep.has(k));
if (stale.length) await cf(`${api}/${ns.id}/bulk/delete`, { method: 'POST', body: JSON.stringify(stale) });
console.log(`Uploaded ${entries.length} files${stale.length ? `, removed ${stale.length} old ones` : ''}.`);

// 2. Worker
const cfgPath = join(here, 'wrangler.jsonc');
const cfg = readFileSync(cfgPath, 'utf8').replace(/("binding": "SITE", "id": ")[^"]*"/, `$1${ns.id}"`);
writeFileSync(cfgPath, cfg);
execFileSync('npx', ['-y', 'wrangler@4', 'deploy'], { cwd: here, stdio: 'inherit' });
