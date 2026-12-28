-- Online invoice: the vehicle inspection results, recommended work and next service due.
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
    'portalPath', case when coalesce(cu ->> 'portalToken', '') <> '' then '/my/' || (cu ->> 'portalToken') end,
    -- The vehicle inspection (rated items only; N/A left out) and when the next service is due.
    'inspection', (select coalesce(jsonb_agg(jsonb_build_object(
        'label', c ->> 'label', 'result', c ->> 'result', 'note', nullif(c ->> 'note', ''), 'kind', c ->> 'kind', 'unit', c ->> 'unit',
        'positions', c -> 'positions', 'readings', c -> 'readings', 'battery', c -> 'battery')), '[]'::jsonb)
      from jsonb_array_elements(coalesce(j -> 'checklist', '[]'::jsonb)) c
      where coalesce(c ->> 'result', '') not in ('', 'na')),
    'nextService', case when coalesce(v ->> 'nextServiceDate', '') <> '' or coalesce(v ->> 'nextServiceKm', '') <> ''
      then jsonb_build_object('date', nullif(v ->> 'nextServiceDate', ''), 'km', nullif(v ->> 'nextServiceKm', '')) end);
end $$;
