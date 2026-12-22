// Drive times for the public booking page: { slug, address } → minutes from the customer's address to the business's
// home base and to the place of each job / time off in the booking window. Addresses are never sent back, only
// [start, end, minutes] for each busy time and the minutes from home.
// Uses Google's Routes API (secret GOOGLE_PLACES_KEY – the same key as address search; the Routes API must be
// enabled on its Google Cloud project). Drive times are cached for 30 days, and each business gets at most
// LIMIT lookups a day, so a bot can't run up the bill. Treats A→B and B→A as the same drive.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const LIMIT = 300; // lookups per business per day
const MAX_PLACES = 40; // distinct places per lookup
const norm = (a: string) => a.trim().toLowerCase().replace(/,?\s*australia$/, '').replace(/\s+/g, ' ');
const pair = (x: string, y: string) => (x < y ? [x, y] : [y, x]) as [string, string];

type Point = [string, string, string | null]; // start, end, address

async function routeMatrix(key: string, origin: string, places: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!places.length) return out;
  const r = await fetch('https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': 'originIndex,destinationIndex,duration,condition',
    },
    body: JSON.stringify({
      origins: [{ waypoint: { address: `${origin}, Australia` } }],
      destinations: places.map((p) => ({ waypoint: { address: `${p}, Australia` } })),
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_UNAWARE',
      regionCode: 'AU',
    }),
  });
  if (!r.ok) throw new Error(`Google ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const rows = (await r.json()) as { destinationIndex?: number; duration?: string; condition?: string }[];
  for (const row of rows) {
    if (row.condition !== 'ROUTE_EXISTS' || !row.duration) continue;
    const secs = parseInt(row.duration, 10);
    if (Number.isFinite(secs)) out.set(places[row.destinationIndex ?? 0], Math.ceil(secs / 60));
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const { slug, address } = (await req.json()) as { slug?: string; address?: string };
    const addr = (address ?? '').trim().slice(0, 200);
    if (!slug || addr.length < 4) return json({ error: 'Address needed.' }, 400);

    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const { data: info, error } = await db.rpc('booking_travel_points', { p_slug: slug });
    if (error) throw error;
    if (!info) return json({ error: 'Travel times are off for this business.' }, 404);
    const { businessId, home, points } = info as { businessId: string; home: string | null; points: Point[] };

    const me = norm(addr);
    const places = [...new Set([home, ...points.map((p) => p[2])].filter((a): a is string => !!a && a.trim().length > 3).map(norm))]
      .filter((p) => p !== me)
      .slice(0, MAX_PLACES);

    // Cached drive times first.
    const mins = new Map<string, number>([[me, 0]]);
    if (places.length) {
      const keys = places.map((p) => pair(me, p));
      const { data: cached } = await db.from('travel_cache').select('a,b,mins')
        .in('a', [...new Set(keys.map((k) => k[0]))]).in('b', [...new Set(keys.map((k) => k[1]))])
        .gt('at', new Date(Date.now() - 30 * 86400_000).toISOString());
      for (const c of cached ?? []) if (c.a === me || c.b === me) mins.set(c.a === me ? c.b : c.a, c.mins);
    }

    const missing = places.filter((p) => !mins.has(p));
    if (missing.length) {
      const key = Deno.env.get('GOOGLE_PLACES_KEY')?.trim();
      if (!key) return json({ error: 'No map service set up.' }, 503);
      const { count } = await db.from('travel_lookups').select('id', { count: 'exact', head: true })
        .eq('business_id', businessId).gt('created_at', new Date(Date.now() - 86400_000).toISOString());
      if ((count ?? 0) >= LIMIT) return json({ error: 'Too many lookups today.' }, 429);
      await db.from('travel_lookups').insert({ business_id: businessId });
      const found = await routeMatrix(key, addr, missing);
      const rows = [...found].map(([p, m]) => { const [a, b] = pair(me, p); return { a, b, mins: m, at: new Date().toISOString() }; });
      if (rows.length) await db.from('travel_cache').upsert(rows);
      for (const [p, m] of found) mins.set(p, m);
    }

    const look = (a: string | null) => (a && a.trim().length > 3 ? mins.get(norm(a)) ?? null : null);
    return json({
      home: look(home),
      busy: points.map(([s, e, a]) => [s, e, look(a)]),
    });
  } catch (e) {
    console.error(e);
    return json({ error: 'Drive times aren\'t available right now.' }, 502);
  }
});
