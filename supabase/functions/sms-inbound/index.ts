// Customer replies → here, from Mobile Message (inbound + status webhooks) or ClickSend (inbound SMS rule).
// Each reply is filed against the business/customer/job (public.receive_sms) and the business is emailed.
// Protected by ?token=SMS_INBOUND_TOKEN, and by Mobile Message's signature when MOBILEMESSAGE_WEBHOOK_SECRET is set.
import { admin } from '../_shared/stripe.ts';

const enc = new TextEncoder();

async function hmacHex(secret: string, text: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
}

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const token = Deno.env.get('SMS_INBOUND_TOKEN');
  if (!token || url.searchParams.get('token') !== token) return new Response('forbidden', { status: 403 });
  if (req.method !== 'POST') return new Response('ok');

  const raw = await req.text();

  // Mobile Message signs every webhook once a signing secret is set in its dashboard.
  const mmSecret = Deno.env.get('MOBILEMESSAGE_WEBHOOK_SECRET');
  const mmTs = req.headers.get('x-mm-timestamp');
  if (mmSecret && mmTs !== null) {
    const sig = req.headers.get('x-mm-signature') ?? '';
    if (Math.abs(Date.now() / 1000 - Number(mmTs)) > 300) return new Response('stale', { status: 400 });
    if (!sameText(await hmacHex(mmSecret, `${mmTs}.${raw}`), sig.toLowerCase())) return new Response('bad signature', { status: 401 });
  }

  let f: Record<string, unknown> = {};
  const type = req.headers.get('content-type') ?? '';
  try {
    if (type.includes('application/json') || raw.trim().startsWith('{')) f = JSON.parse(raw);
    else f = Object.fromEntries(new URLSearchParams(raw).entries());
  } catch {
    return new Response('bad request', { status: 400 });
  }
  const s = (k: string) => String(f[k] ?? '').trim();

  // Mobile Message delivery receipt: only failures matter (one per message part).
  if (!s('type') && (s('status') === 'delivered' || s('status') === 'failed') && s('message_id')) {
    if (s('status') === 'failed') {
      const { error } = await admin.rpc('sms_delivery_failed', { p_ref: s('custom_ref') });
      if (error) console.error('sms_delivery_failed failed', error);
    }
    return new Response('ok');
  }

  const isMM = 'original_custom_ref' in f || 'received_at' in f;
  const from = s('from') || s('sender') || s('originator');
  const body = s('body') || s('message') || s('text');
  if (!from || !body) return new Response('ignored');
  const { error } = await admin.rpc('receive_sms', {
    p_from: from,
    p_body: body,
    p_custom: s('original_custom_ref') || s('custom_string') || s('original_custom_string'),
    // Mobile Message has no id for the reply itself; sender + time is the same on every retry of one reply.
    p_provider_id: isMM ? `mm:${from}:${s('received_at')}` : s('message_id') || s('messageid'),
  });
  if (error) {
    console.error('receive_sms failed', error);
    return new Response('error', { status: 500 });
  }
  return new Response('ok');
});
