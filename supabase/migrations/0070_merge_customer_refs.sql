-- Merge customers: server-side rows that point at a customer id follow it to the customer it was merged into.
create or replace function public.merge_customer_refs(bid uuid, p_from text, p_to text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(bid) then raise exception 'Not allowed'; end if;
  update public.sms_inbound set customer_id = p_to where business_id = bid and customer_id = p_from;
  -- Keep the merged-into customer's saved card if it has one; otherwise take the other's.
  update public.stripe_customers set spannr_customer_id = p_to
   where business_id = bid and spannr_customer_id = p_from
     and not exists (select 1 from public.stripe_customers s where s.business_id = bid and s.spannr_customer_id = p_to);
end $$;
revoke execute on function public.merge_customer_refs(uuid, text, text) from public, anon;
grant execute on function public.merge_customer_refs(uuid, text, text) to authenticated;
