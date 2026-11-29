-- Automatic quote follow-up: a quote (or video walk-around) that was sent but not answered gets one
-- friendly text/email after a few days, during business hours, with the link again.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('confirmation', 'reminder', 'receipt', 'message', 'payment_reminder', 'review_request', 'service_reminder', 'quote_followup'));

alter table public.walkarounds add column if not exists followed_up_at timestamptz;

create or replace function public.queue_quote_followups() returns int
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  n int := 0;
  qf jsonb;
  days int;
  local_now timestamp;
  link text;
  first text;
  biz text;
  car text;
  body text;
  sms_text text;
  addr text;
  ch text;
  sent_any boolean;
begin
  for r in
    select w.id as wid, w.business_id, w.job_id, w.token, w.kind, w.delivered_at, w.content as wc,
      s.data as st, c.data as cd, j.data as jd,
      coalesce(nullif(s.data ->> 'timezone', ''), 'Australia/Sydney') as tz
    from public.walkarounds w
    join public.settings s on s.business_id = w.business_id and s.id = 'settings' and not s.deleted
    join public.jobs j on j.business_id = w.business_id and j.id = w.job_id and not j.deleted
    join public.customers c on c.business_id = w.business_id and c.id = j.data ->> 'customerId' and not c.deleted
    where w.kind in ('quote', 'walkaround')
      and w.delivered_at is not null and w.responded_at is null and w.followed_up_at is null
      and w.expires_at > now()
      and coalesce((s.data -> 'notify' -> 'quoteFollowUp' ->> 'enabled')::boolean, false)
      and w.delivered_at >= to_timestamp(coalesce((s.data -> 'notify' -> 'quoteFollowUp' ->> 'enabledAt')::bigint, 0) / 1000.0)
      and not coalesce((c.data ->> 'noAutoMessages')::boolean, false)
      and j.data ->> 'status' in ('quote', 'scheduled', 'in_progress', 'waiting')
      and public.plan_rank(public.business_plan(w.business_id)) >= 2
  loop
    qf := r.st -> 'notify' -> 'quoteFollowUp';
    days := greatest(1, coalesce((qf ->> 'days')::int, 2));
    if now() < r.delivered_at + make_interval(days => days) then continue; end if;
    -- Business hours: Mon–Sat, 9am–6pm in the business's time zone.
    local_now := now() at time zone r.tz;
    if extract(dow from local_now) = 0 or local_now::time < time '09:00' or local_now::time >= time '18:00' then continue; end if;
    -- Only the newest unanswered request for a job (an older one was replaced).
    if exists (select 1 from public.walkarounds x where x.job_id = r.job_id and x.business_id = r.business_id
               and x.kind in ('quote', 'walkaround') and x.created_at > (select created_at from public.walkarounds where id = r.wid)) then
      update public.walkarounds set followed_up_at = now() where id = r.wid;
      continue;
    end if;

    link := 'https://app.spannr.au/v/' || r.token;
    biz := coalesce(nullif(r.st ->> 'businessName', ''), 'us');
    first := coalesce(nullif(split_part(trim(coalesce(r.cd ->> 'name', '')), ' ', 1), ''), 'there');
    car := coalesce(nullif(r.wc ->> 'vehicle', ''), 'your car');
    body := 'Hi ' || first || ', just checking you got the quote for ' || car || ' from ' || biz
      || '. You can look at it and approve it here: ' || link
      || case when coalesce(r.st ->> 'phone', '') <> '' then ' – or call us on ' || (r.st ->> 'phone') || ' with any questions.' else '' end;
    sms_text := 'Hi ' || first || ', just checking you got your quote from ' || biz || '. Approve it here: ' || link;

    sent_any := false;
    foreach ch in array array['sms', 'email'] loop
      if ch = 'sms' and not coalesce((r.st -> 'notify' ->> 'sms')::boolean, true) then continue; end if;
      if ch = 'email' and not coalesce((r.st -> 'notify' ->> 'email')::boolean, true) then continue; end if;
      addr := case when ch = 'sms' then public.au_mobile(r.cd ->> 'phone') else nullif(trim(coalesce(r.cd ->> 'email', '')), '') end;
      if addr is null then continue; end if;
      insert into public.notifications (business_id, job_id, kind, channel, booking_at, to_address, subject, body)
      values (r.business_id, r.job_id, 'quote_followup', ch, r.delivered_at, addr,
        'Your quote from ' || biz, case when ch = 'sms' then sms_text else body end)
      on conflict do nothing;
      if found then n := n + 1; sent_any := true; end if;
    end loop;
    update public.walkarounds set followed_up_at = now() where id = r.wid;
  end loop;
  if n > 0 then perform public.send_notifications(); end if;
  return n;
end $$;
revoke all on function public.queue_quote_followups() from public, anon, authenticated;

select cron.unschedule('spannr-quote-followups') where exists (select 1 from cron.job where jobname = 'spannr-quote-followups');
select cron.schedule('spannr-quote-followups', '12,42 * * * *', 'select public.queue_quote_followups()');
