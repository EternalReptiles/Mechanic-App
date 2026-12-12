// Customer's quote / walk-around page asks for its video: { token } → a short-lived signed URL.
// The videos bucket is private, so a video can only be watched through a link that is still valid
// (not expired). Staff watch in the app with their own signed URLs.
import { createClient } from 'npm:@supabase/supabase-js@2.47.10';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

/** How long one signed video URL works – enough to watch, short enough that a copied URL soon stops working. */
const SECONDS = 2 * 60 * 60;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  let token = '';
  try { token = String((await req.json()).token ?? ''); } catch { return json({ error: 'Bad request' }, 400); }
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) return json({ error: 'Link not found' }, 404);

  const { data: path, error } = await admin.rpc('walk_video_path', { p_token: token });
  if (error) return json({ error: 'Could not load the video' }, 500);
  if (!path) return json({ error: 'Link not found or expired' }, 404);

  const { data, error: e2 } = await admin.storage.from('walkaround-videos').createSignedUrl(path as string, SECONDS);
  if (e2 || !data) return json({ error: 'Could not load the video' }, 500);
  return json({ url: data.signedUrl });
});
