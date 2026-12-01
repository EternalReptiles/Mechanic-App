-- A customer-facing invoice page (app.spannr.au/i/<token>): the full invoice in the business's branding,
-- with a Pay now button that goes to Stripe. Sent instead of Stripe's own page (which hides the lines).
alter table public.stripe_invoices add column if not exists view_token text;
update public.stripe_invoices set view_token = encode(extensions.gen_random_bytes(12), 'hex') where view_token is null;
alter table public.stripe_invoices alter column view_token set default encode(extensions.gen_random_bytes(12), 'hex');
create unique index if not exists stripe_invoices_view_token on public.stripe_invoices (view_token);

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
      'bsb', st ->> 'bsb', 'accountNumber', st ->> 'accountNumber', 'accountName', st ->> 'accountName'),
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
    'dueDays', coalesce((st ->> 'paymentTermsDays')::int, 7));
end $$;
revoke all on function public.public_invoice(text) from public;
grant execute on function public.public_invoice(text) to anon, authenticated;
