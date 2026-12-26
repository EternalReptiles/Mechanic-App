-- Customer page, shared automatically:
--  * "portal_welcome": once per customer, the day after a paid job, a text (or email) with their own page link
--    (settings.notify.portalWelcome.enabled). The link is made on the server if the customer has none yet.
--  * The online invoice (/i/<token>) links to the customer's page when they have one – so every job shows it.
--  * A customer's portalToken is kept when a phone saves an older copy of the customer without it.

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('confirmation', 'reminder', 'receipt', 'message', 'payment_reminder', 'review_request', 'service_reminder',
                  'quote_followup', 'portal_welcome'));

create or replace function public.sms_final_body(biz text, kind text, body text) returns text
language sql immutable set search_path = '' as $$
  select case when biz is not null and position(lower(biz) in lower(body)) = 0 then biz || ': ' || body else body end
    || case when kind in ('confirmation', 'reminder') then E'\nReply Y to confirm, C to cancel.'
            when kind in ('service_reminder', 'review_request', 'portal_welcome') then E'\nReply STOP to opt out.'
            else '' end;
$$;

create or replace function public.notification_sms_est() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Marketing-type emails (service reminders, review requests, customer page welcome) carry a one-click unsubscribe.
  if new.channel = 'email' and new.kind in ('service_reminder', 'review_request', 'portal_welcome') and position('/unsubscribe/' in new.body) = 0 then
    new.body := new.body || E'\n\nDon''t want these emails? Unsubscribe: https://app.spannr.au/unsubscribe/' || new.id::text;
  end if;
  if new.channel = 'sms' then
    new.body := public.sms_tidy(new.business_id, new.body);
    new.sms_est := public.sms_part_count(public.sms_final_body(
      (select nullif(trim(s.data ->> 'businessName'), '') from public.settings s where s.business_id = new.business_id and s.id = 'settings'),
      new.kind, new.body));
  end if;
  return new;
end $$;

-- A random, URL-safe link token like the app makes (18 random bytes → 24 characters).
create or replace function public.new_portal_token() returns text
language sql volatile set search_path = '' as $$
  select translate(rtrim(encode(extensions.gen_random_bytes(18), 'base64'), '='), '+/', '-_');
$$;

-- Keep the customer's page link when a phone saves an older copy of the customer that doesn't have it yet.
-- (Resetting the link in the app replaces the token, it never just removes it.)
create or replace function public.keep_portal_token() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(old.data ->> 'portalToken', '') <> '' and coalesce(new.data ->> 'portalToken', '') = '' and not new.deleted then
    new.data := new.data || jsonb_build_object('portalToken', old.data ->> 'portalToken');
  end if;
  return new;
end $$;
drop trigger if exists customers_keep_portal on public.customers;
create trigger customers_keep_portal before update on public.customers
  for each row execute function public.keep_portal_token();

create or replace function public.queue_portal_welcomes() returns int
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  n int := 0;
  pw jsonb;
  paid timestamptz;
  local_now timestamp;
  ch text;
  addr text;
  body text;
  biz text;
  tok text;
  url text;
begin
  for r in
    select distinct on (c.business_id, c.id)
      j.business_id, j.id as job_id, j.data as jd, s.data as st, c.id as cust_id, c.data as cd,
      coalesce(nullif(s.data ->> 'timezone', ''), 'Australia/Sydney') as tz
    from public.jobs j
    join public.settings s on s.business_id = j.business_id and s.id = 'settings' and not s.deleted
    join public.businesses b on b.id = j.business_id and b.closed_at is null
    join public.customers c on c.business_id = j.business_id and c.id = j.data ->> 'customerId' and not c.deleted
    where not j.deleted and j.data ->> 'imported' is null and j.data ->> 'status' = 'paid' and coalesce(j.data ->> 'paidAt', '') <> ''
      and coalesce((s.data -> 'notify' -> 'portalWelcome' ->> 'enabled')::boolean, false)
      and not coalesce((c.data ->> 'noAutoMessages')::boolean, false)
      and public.plan_rank(public.business_plan(j.business_id)) >= 2
      and (j.data ->> 'paidAt')::timestamptz > now() - interval '4 days'
      -- Once per customer, ever.
      and not exists (select 1 from public.notifications x where x.business_id = c.business_id
                      and x.job_id = 'customer:' || c.id and x.kind = 'portal_welcome')
    order by c.business_id, c.id, (j.data ->> 'paidAt')::timestamptz
  loop
    local_now := now() at time zone r.tz;
    if local_now::time < time '09:30' or local_now::time >= time '19:00' then continue; end if;
    pw := r.st -> 'notify' -> 'portalWelcome';
    paid := (r.jd ->> 'paidAt')::timestamptz;
    -- The day after payment (so it doesn't land with the receipt or a review request).
    if (paid at time zone r.tz)::date >= local_now::date then continue; end if;
    if paid < to_timestamp(coalesce((pw ->> 'enabledAt')::bigint, 0) / 1000.0) then continue; end if;

    ch := case when public.au_mobile(r.cd ->> 'phone') is not null and coalesce((r.st -> 'notify' ->> 'sms')::boolean, true) then 'sms'
               when nullif(trim(coalesce(r.cd ->> 'email', '')), '') is not null and coalesce((r.st -> 'notify' ->> 'email')::boolean, true) then 'email' end;
    if ch is null then continue; end if;
    addr := case when ch = 'sms' then public.au_mobile(r.cd ->> 'phone') else trim(r.cd ->> 'email') end;

    tok := nullif(r.cd ->> 'portalToken', '');
    if tok is null then
      tok := public.new_portal_token();
      update public.customers set data = data || jsonb_build_object('portalToken', tok),
        updated_at = greatest(updated_at + 1, (extract(epoch from now()) * 1000)::bigint)
      where business_id = r.business_id and id = r.cust_id;
    end if;
    url := 'https://app.spannr.au/my/' || tok;
    biz := coalesce(nullif(r.st ->> 'businessName', ''), 'us');
    body := 'Hi ' || coalesce(nullif(split_part(trim(r.cd ->> 'name'), ' ', 1), ''), 'there')
      || ', thanks for choosing ' || biz || '! Your car''s history & invoices: ' || url;   -- fits one text

    insert into public.notifications (business_id, job_id, kind, channel, booking_at, to_address, subject, body)
    values (r.business_id, 'customer:' || r.cust_id, 'portal_welcome', ch, paid, addr, 'Your car''s page with ' || biz, body)
    on conflict do nothing;
    if found then n := n + 1; end if;
  end loop;
  if n > 0 then perform public.send_notifications(); end if;
  return n;
end $$;
revoke all on function public.queue_portal_welcomes() from public, anon, authenticated;

select cron.unschedule('spannr-portal-welcomes') where exists (select 1 from cron.job where jobname = 'spannr-portal-welcomes');
select cron.schedule('spannr-portal-welcomes', '27,57 * * * *', 'select public.queue_portal_welcomes()');

-- The online invoice links to the customer's own page (when they have one).
create or replace function public.public_invoice(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  i record;
  j jsonb;
  st jsonb;
  cu jsonb;
  v jsonb;
  gst boolean;
  lines jsonb;
  sub numeric;
begin
  if coalesce(length(p_token), 0) < 16 then return null; end if;
  select * into i from public.stripe_invoices where view_token = p_token;
  if not found or i.status = 'void' then return null; end if;
  if exists (select 1 from public.businesses b where b.id = i.business_id and b.closed_at is not null) then return null; end if;
  select data into j from public.jobs where business_id = i.business_id and id = i.job_id and not deleted;
  if j is null then return null; end if;
  select data into st from public.settings where business_id = i.business_id and id = 'settings';
  select data into cu from public.customers where business_id = i.business_id and id = j ->> 'customerId';
  select data into v from public.vehicles where business_id = i.business_id and id = j ->> 'vehicleId';
  gst := coalesce((st ->> 'gstRegistered')::boolean, true);
  select coalesce(jsonb_agg(jsonb_build_object(
      'description', l ->> 'description', 'qty', (l ->> 'qty')::numeric, 'unitPrice', (l ->> 'unitPrice')::numeric,
      'amount', round((l ->> 'qty')::numeric * (l ->> 'unitPrice')::numeric, 2))), '[]'::jsonb),
    coalesce(sum((l ->> 'qty')::numeric * (l ->> 'unitPrice')::numeric), 0)
    into lines, sub from jsonb_array_elements(coalesce(j -> 'lineItems', '[]'::jsonb)) l;
  return jsonb_build_object(
    'business', jsonb_build_object('name', st ->> 'businessName', 'phone', st ->> 'phone', 'email', st ->> 'email',
      'logo', nullif(st ->> 'logo', ''), 'brandColor', st ->> 'brandColor', 'address', st ->> 'address', 'abn', st ->> 'abn',
      'bsb', st ->> 'bsb', 'accountNumber', st ->> 'accountNumber', 'accountName', st ->> 'accountName',
      'bankName', st ->> 'bankName', 'preferBank', coalesce((st ->> 'preferBankTransfer')::boolean, false)),
    'customer', jsonb_build_object('name', cu ->> 'name', 'address', cu ->> 'address'),
    'vehicle', case when v is null then null else jsonb_build_object('rego', v ->> 'rego', 'make', v ->> 'make', 'model', v ->> 'model',
      'year', v ->> 'year') end,
    'odometer', j ->> 'odometer',
    'jobNumber', (j ->> 'number')::int,
    'title', j ->> 'title',
    'poNumber', j ->> 'poNumber',
    'workNotes', left(j ->> 'workNotes', 2000),
    'invoiceNumber', i.number,
    'issued', coalesce(nullif(j ->> 'invoicedAt', ''), i.created_at::text),
    'lines', lines,
    'gst', gst,
    'subtotal', round(sub, 2),
    'gstAmount', case when gst then round(sub * 0.1, 2) else 0 end,
    'total', i.total / 100.0,
    'paid', i.status = 'paid' or j ->> 'status' = 'paid',
    'paidAt', coalesce(i.paid_at::text, nullif(j ->> 'paidAt', '')),
    'payUrl', case when i.status = 'open' then i.hosted_invoice_url end,
    'dueDays', coalesce((st ->> 'paymentTermsDays')::int, 7),
    'portalPath', case when coalesce(cu ->> 'portalToken', '') <> '' then '/my/' || (cu ->> 'portalToken') end);
end $$;

-- Every invoice gets the customer's page link: make it when the first invoice is created, if they have none.
create or replace function public.invoice_portal_token() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.customers c set data = c.data || jsonb_build_object('portalToken', public.new_portal_token()),
    updated_at = greatest(c.updated_at + 1, (extract(epoch from now()) * 1000)::bigint)
  from public.jobs j
  where j.business_id = new.business_id and j.id = new.job_id
    and c.business_id = j.business_id and c.id = j.data ->> 'customerId' and not c.deleted
    and coalesce(c.data ->> 'portalToken', '') = '';
  return null;
end $$;
drop trigger if exists stripe_invoices_portal_token on public.stripe_invoices;
create trigger stripe_invoices_portal_token after insert on public.stripe_invoices
  for each row execute function public.invoice_portal_token();
