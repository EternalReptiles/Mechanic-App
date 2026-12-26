-- Push notification to the owner / admins when a customer pays an invoice by card (Stripe).
create or replace function public.push_invoice_paid() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text; num text;
begin
  if new.status <> 'paid' or old.status is not distinct from 'paid' or new.job_id is null then return new; end if;
  select nullif(c.data ->> 'name', ''), j.data ->> 'number' into who, num
  from public.jobs j left join public.customers c on c.business_id = j.business_id and c.id::text = j.data ->> 'customerId'
  where j.business_id = new.business_id and j.id = new.job_id;
  perform public.push_to_business(new.business_id,
    '💳 Paid ' || to_char(coalesce(new.total, 0) / 100.0, 'FM$999,999,990.00'),
    coalesce(who, 'A customer') || ' paid' || coalesce(' job #' || num, ' their invoice') || ' by card.',
    '/jobs/' || new.job_id, true);
  return new;
exception when others then return new;
end $$;

drop trigger if exists push_invoice_paid on public.stripe_invoices;
create trigger push_invoice_paid after update of status on public.stripe_invoices
  for each row execute function public.push_invoice_paid();
