// Sends push notifications to a business's phones: iPhones through Apple's push service (APNs, token auth),
// Android phones through Firebase Cloud Messaging (FCM HTTP v1, with a Google service account).
// Called from the database (public.push_to_business) with the PUSH_TOKEN; not callable by app users.
import { admin } from '../_shared/stripe.ts';

const TEAM = Deno.env.get('APNS_TEAM_ID') ?? '';
const KEY_ID = Deno.env.get('APNS_KEY_ID') ?? '';
const BUNDLE = Deno.env.get('APNS_BUNDLE_ID') ?? 'au.spannr.app';
const HOSTS = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' } as const;

const b64url = (buf: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof buf === 'string' ? new TextEncoder().encode(buf) : new Uint8Array(buf as ArrayBuffer);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

let cached: { jwt: string; at: number } | null = null;
async function apnsJwt(): Promise<string> {
  if (cached && Date.now() - cached.at < 40 * 60 * 1000) return cached.jwt; // Apple wants a refresh every 20–60 min
  // Forgiving: tolerate pasted quotes, literal "\n", spaces and the BEGIN/END lines.
  const pem = (Deno.env.get('APNS_KEY') ?? '')
    .replace(/\\n/g, '\n')
    .replace(/-----(BEGIN|END)[^-]*-----/g, '')
    .replace(/[^A-Za-z0-9+/=]/g, '');
  let der: Uint8Array;
  try {
    der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  } catch {
    throw new Error(`key text isn't valid base64 (${pem.length} characters after cleaning)`);
  }
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  } catch (e) {
    throw new Error(`${(e as Error).message} – the key is ${der.length} bytes (an Apple .p8 key is about 138 bytes)`);
  }
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: KEY_ID }));
  const claims = b64url(JSON.stringify({ iss: TEAM, iat: Math.floor(Date.now() / 1000) }));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${head}.${claims}`));
  const jwt = `${head}.${claims}.${b64url(sig)}`;
  cached = { jwt, at: Date.now() };
  return jwt;
}

async function sendOne(token: string, env: 'production' | 'sandbox', payload: unknown) {
  const res = await fetch(`${HOSTS[env]}/3/device/${token}`, {
    method: 'POST',
    headers: {
      authorization: `bearer ${await apnsJwt()}`,
      'apns-topic': BUNDLE,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const text = res.status === 200 ? '' : await res.text();
  let reason = '';
  try { reason = text ? (JSON.parse(text).reason as string) : ''; } catch { reason = text.slice(0, 80); }
  return { status: res.status, reason };
}


// ---------- Android: Firebase Cloud Messaging ----------

type ServiceAccount = { project_id: string; client_email: string; private_key: string };
function serviceAccount(): ServiceAccount | null {
  const raw = Deno.env.get('FCM_SERVICE_ACCOUNT') ?? '';
  if (!raw.trim()) return null;
  try {
    const sa = JSON.parse(raw) as ServiceAccount;
    return sa.project_id && sa.client_email && sa.private_key ? sa : null;
  } catch {
    return null;
  }
}

let fcmCached: { token: string; at: number } | null = null;
/** A Google OAuth access token for FCM, from the service account (valid an hour; refreshed after 50 min). */
async function fcmAccessToken(sa: ServiceAccount): Promise<string> {
  if (fcmCached && Date.now() - fcmCached.at < 50 * 60 * 1000) return fcmCached.token;
  const pem = sa.private_key.replace(/\\n/g, '\n').replace(/-----(BEGIN|END)[^-]*-----/g, '').replace(/[^A-Za-z0-9+/=]/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${claims}`));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${b64url(sig)}` }),
  });
  const j = await res.json();
  if (!res.ok || !j.access_token) throw new Error(`Google sign-in failed: ${j.error_description ?? j.error ?? res.status}`);
  fcmCached = { token: j.access_token as string, at: Date.now() };
  return fcmCached.token;
}

async function sendAndroid(sa: ServiceAccount, token: string, title: string, body: string, url: string) {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await fcmAccessToken(sa)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ message: {
      token,
      notification: { title, body },
      data: { url: url || '/' },
      android: { priority: 'HIGH', notification: { sound: 'default', default_vibrate_timings: true } },
    } }),
  });
  if (res.ok) return { status: 200, reason: '' };
  let reason = '';
  try { const j = await res.json(); reason = j?.error?.details?.find((d: any) => d.errorCode)?.errorCode ?? j?.error?.status ?? ''; } catch { /* ignore */ }
  return { status: res.status, reason: reason || String(res.status) };
}

Deno.serve(async (req) => {
  const token = Deno.env.get('PUSH_TOKEN');
  if (!token || req.headers.get('x-push-token') !== token) return new Response('forbidden', { status: 403 });
  const apnsReady = !!KEY_ID && !!Deno.env.get('APNS_KEY');
  const sa = serviceAccount();
  if (!apnsReady && !sa) return Response.json({ ok: false, error: 'No push keys configured (APNs or FCM)' }, { status: 503 });
  if (apnsReady) {
    try {
      await apnsJwt();
    } catch (e) {
      return Response.json({ ok: false, error: `APNs key couldn't be read: ${(e as Error).message}` }, { status: 500 });
    }
  }
  const { business_id, title, body, url, admins_only } = await req.json();

  let users: string[] | null = null;
  if (admins_only) {
    const { data } = await admin.from('members').select('user_id').eq('business_id', business_id).in('role', ['owner', 'admin']);
    users = (data ?? []).map((m) => m.user_id);
  }
  let q = admin.from('push_devices').select('token, user_id, apns_env, platform').eq('business_id', business_id);
  if (users) q = q.in('user_id', users.length ? users : ['00000000-0000-0000-0000-000000000000']);
  const { data: devices } = await q;

  const payload = { aps: { alert: { title, body }, sound: 'default' }, url: url || '/' };
  const results: Record<string, number> = {};
  const count = (k: string) => { results[k] = (results[k] ?? 0) + 1; };
  for (const d of devices ?? []) {
    if (d.platform === 'android') {
      if (!sa) { count('android: FCM not configured'); continue; }
      try {
        const r = await sendAndroid(sa, d.token, title, body, url);
        // The app was uninstalled or the token replaced: forget this phone.
        if (r.status === 404 || r.reason === 'UNREGISTERED') {
          await admin.from('push_devices').delete().eq('token', d.token);
        }
        count(`android ${r.reason || 'ok'}`);
      } catch (e) {
        count(`android error: ${(e as Error).message}`.slice(0, 120));
      }
      continue;
    }
    if (!apnsReady) { count('ios: APNs not configured'); continue; }
    // Builds installed from Xcode use Apple's sandbox; App Store / TestFlight builds use production.
    const order: ('production' | 'sandbox')[] = d.apns_env === 'sandbox' ? ['sandbox', 'production'] : ['production', 'sandbox'];
    let r: { status: number; reason: string };
    try {
      r = await sendOne(d.token, order[0], payload);
    } catch (e) {
      results[`error: ${(e as Error).message}`.slice(0, 120)] = 1;
      continue;
    }
    if (r.status === 400 && r.reason === 'BadDeviceToken') {
      r = await sendOne(d.token, order[1], payload);
      if (r.status === 200) await admin.from('push_devices').update({ apns_env: order[1] }).eq('token', d.token);
    } else if (r.status === 200 && !d.apns_env) {
      await admin.from('push_devices').update({ apns_env: order[0] }).eq('token', d.token);
    }
    if (r.status === 410 || (r.status === 400 && r.reason === 'BadDeviceToken')) {
      await admin.from('push_devices').delete().eq('token', d.token); // uninstalled / invalid
    }
    results[r.reason || String(r.status)] = (results[r.reason || String(r.status)] ?? 0) + 1;
  }
  return Response.json({ ok: true, sent: devices?.length ?? 0, results });
});
