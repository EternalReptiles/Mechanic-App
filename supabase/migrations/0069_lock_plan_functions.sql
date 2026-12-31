-- business_plan and sms_used_this_month don't need to be callable without logging in.
revoke execute on function public.business_plan(uuid) from public, anon;
revoke execute on function public.sms_used_this_month(uuid) from public, anon;
grant execute on function public.business_plan(uuid) to authenticated, service_role;
grant execute on function public.sms_used_this_month(uuid) to authenticated, service_role;
