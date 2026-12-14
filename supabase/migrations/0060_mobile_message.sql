-- Texts go through Mobile Message (Australian, cheaper per text, free dedicated reply number).
-- ClickSend stays as a fallback: if the Mobile Message secrets are missing, texts go through ClickSend as before.
--
-- Vault secrets for Mobile Message:
--   mobilemessage_username  API username (Mobile Message → Settings → API)
--   mobilemessage_password  API password
--   mobilemessage_sender    the dedicated number texts come from, e.g. 61491570006 (replies only work from a number)
--
-- One Spannr account and one number for every business. Each text carries the notification id as custom_ref;
-- Mobile Message returns it on replies as original_custom_ref, so receive_sms files the reply under the right business.

alter table public.notifications add column if not exists sms_provider text;

-- Which SMS provider is set up: Mobile Message wins when its secrets are there.
create or replace function public.sms_provider() returns text
language sql stable security definer set search_path = '' as $$
  select case
    when coalesce(public.notify_secret('mobilemessage_username'), '') <> ''
     and coalesce(public.notify_secret('mobilemessage_password'), '') <> ''
     and coalesce(public.notify_secret('mobilemessage_sender'), '') <> '' then 'mobilemessage'
    when coalesce(public.notify_secret('clicksend_username'), '') <> ''
     and coalesce(public.notify_secret('clicksend_api_key'), '') <> '' then 'clicksend'
  end;
$$;
revoke execute on function public.sms_provider() from public, anon, authenticated;

create or replace function public.notify_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'sms', public.sms_provider() is not null,
    'email', exists (select 1 from vault.decrypted_secrets where name = 'resend_api_key' and coalesce(decrypted_secret, '') <> '')
       and exists (select 1 from vault.decrypted_secrets where name = 'email_from' and coalesce(decrypted_secret, '') <> '')
  );
$$;

create or replace function public.send_notifications() returns int
language plpgsql security definer set search_path = '' as $$
declare
  m record;
  n int := 0;
  provider text := public.sms_provider();
  cs_user text := public.notify_secret('clicksend_username');
  cs_key text := public.notify_secret('clicksend_api_key');
  sms_from text := public.notify_secret('sms_from');
  mm_user text := public.notify_secret('mobilemessage_username');
  mm_pass text := public.notify_secret('mobilemessage_password');
  mm_sender text := regexp_replace(coalesce(public.notify_secret('mobilemessage_sender'), ''), '[^0-9A-Za-z]', '', 'g');
  rs_key text := public.notify_secret('resend_api_key');
  email_from text := public.notify_secret('email_from');
  st jsonb;
  req bigint;
  biz text;
  sms_body text;
begin
  for m in select * from public.notifications where status = 'queued' order by created_at limit 50 for update skip locked loop
    select data into st from public.settings where business_id = m.business_id and id = 'settings';
    biz := nullif(trim(coalesce(st ->> 'businessName', '')), '');
    if m.channel = 'sms' then
      -- Make it obvious which business is texting, and that it's powered by Spannr.
      sms_body := public.sms_final_body(biz, m.kind, m.body);
      -- Monthly text allowance for the business's plan.
      if (select coalesce(sum(coalesce(x.sms_parts, x.sms_est, 1)), 0) from public.notifications x
          where x.business_id = m.business_id and x.channel = 'sms' and x.status in ('sent', 'sending')
            and x.created_at >= date_trunc('month', now() at time zone 'Australia/Sydney') at time zone 'Australia/Sydney')
         + coalesce(m.sms_est, 1) > public.plan_sms_allowance(public.business_plan(m.business_id)) then
        update public.notifications set status = 'skipped', error = 'Monthly text allowance used up for this plan' where id = m.id;
        continue;
      end if;
      if provider is null then
        update public.notifications set status = 'skipped', error = 'Text messages are not set up yet' where id = m.id;
        continue;
      end if;
      if provider = 'mobilemessage' then
        -- Spannr keeps its own STOP list per business (receive_sms), so Mobile Message's account-wide
        -- unsubscribe list must not block a customer from every other business on the shared number.
        select net.http_post(
          url := 'https://api.mobilemessage.com.au/v1/messages',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Idempotency-Key', m.id::text,
            'Authorization', 'Basic ' || replace(encode(convert_to(mm_user || ':' || mm_pass, 'UTF8'), 'base64'), E'\n', '')),
          body := jsonb_build_object(
            'enable_unicode', true,
            'shorten_urls', false,
            'ignore_unsubscribes', true,
            'messages', jsonb_build_array(jsonb_build_object(
              'to', ltrim(m.to_address, '+'), 'message', sms_body, 'sender', mm_sender, 'custom_ref', m.id::text))),
          timeout_milliseconds := 15000) into req;
      else
        select net.http_post(
          url := 'https://rest.clicksend.com/v3/sms/send',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Basic ' || replace(encode(convert_to(cs_user || ':' || cs_key, 'UTF8'), 'base64'), E'\n', '')),
          body := jsonb_build_object('messages', jsonb_build_array(
            jsonb_strip_nulls(jsonb_build_object('source', 'spannr', 'to', m.to_address, 'body', sms_body, 'from', nullif(sms_from, ''), 'custom_string', m.id::text)))),
          timeout_milliseconds := 15000) into req;
      end if;
      update public.notifications set status = 'sending', request_id = req, sms_provider = provider where id = m.id;
    else
      if coalesce(rs_key, '') = '' or coalesce(email_from, '') = '' then
        update public.notifications set status = 'skipped', error = 'Email is not set up yet' where id = m.id;
        continue;
      end if;
      select net.http_post(
        url := 'https://api.resend.com/emails',
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || rs_key),
        body := jsonb_strip_nulls(jsonb_build_object(
          'from', coalesce(nullif(st ->> 'businessName', ''), 'Spannr') || ' <' || email_from || '>',
          'to', jsonb_build_array(m.to_address),
          'reply_to', nullif(st ->> 'email', ''),
          'subject', m.subject,
          'text', m.body || E'\n\n—\nPowered by Spannr',
          'html', public.email_html(st, m.body),
          'attachments', public.email_logo(st))),
        timeout_milliseconds := 15000) into req;
      update public.notifications set status = 'sending', request_id = req where id = m.id;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Reads each provider's answer: sent or failed, how many parts, and what it cost.
create or replace function public.check_notifications() returns int
language plpgsql security definer set search_path = '' as $$
declare
  m record; resp record; n int := 0; cs_status text; r jsonb;
  mm_price numeric := nullif((select value ->> 'credit_price' from public.platform_status where key = 'mobilemessage'), '')::numeric;
begin
  for m in select * from public.notifications where status = 'sending' and request_id is not null for update skip locked loop
    select status_code, content, error_msg into resp from net._http_response where id = m.request_id;
    if not found then
      if m.created_at < now() - interval '15 minutes' then
        update public.notifications set status = 'failed', error = 'No response from provider' where id = m.id;
      end if;
      continue;
    end if;
    if resp.status_code between 200 and 299 then
      if m.channel = 'sms' and m.sms_provider = 'mobilemessage' then
        r := (resp.content::jsonb) -> 'results' -> 0;
        if coalesce(r ->> 'status', '') <> 'success' then
          update public.notifications set status = 'failed',
            error = left('Text not sent: ' || coalesce(r ->> 'error', case when r ->> 'status' = 'blocked' then 'number has unsubscribed' end, r ->> 'status', 'unknown error'), 300)
          where id = m.id;
          n := n + 1;
          continue;
        end if;
        update public.notifications set status = 'sent', sent_at = now(), error = null,
          sms_parts = nullif(r ->> 'cost', '')::int,
          sms_cost = nullif(r ->> 'cost', '')::numeric * mm_price
        where id = m.id;
      elsif m.channel = 'sms' then
        cs_status := (resp.content::jsonb) -> 'data' -> 'messages' -> 0 ->> 'status';
        if cs_status is not null and cs_status <> 'SUCCESS' then
          update public.notifications set status = 'failed', error = 'Text not sent: ' || cs_status where id = m.id;
          n := n + 1;
          continue;
        end if;
        update public.notifications set status = 'sent', sent_at = now(), error = null,
          sms_parts = nullif((resp.content::jsonb) -> 'data' -> 'messages' -> 0 ->> 'message_parts', '')::int,
          sms_cost = nullif((resp.content::jsonb) -> 'data' -> 'messages' -> 0 ->> 'message_price', '')::numeric
        where id = m.id;
      else
        update public.notifications set status = 'sent', sent_at = now(), error = null where id = m.id;
      end if;
    else
      update public.notifications set status = 'failed',
        error = left(coalesce(resp.error_msg, 'HTTP ' || resp.status_code || ': ' || coalesce(resp.content, '')), 300)
      where id = m.id;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Mobile Message credit watch (credits = texts). Same idea as check_clicksend_credit: Spannr admins get a push,
-- an email and a red banner when it runs low or a text fails for lack of credit.
create or replace function public.mobilemessage_low_threshold() returns int language sql immutable as $$ select 300 $$;

create or replace function public.check_mobilemessage_credit() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  st jsonb;
  resp record;
  bal int;
  failed int;
  low boolean;
  req bigint;
  mm_user text := public.notify_secret('mobilemessage_username');
  mm_pass text := public.notify_secret('mobilemessage_password');
  a record;
  msg text;
begin
  if coalesce(mm_user, '') = '' or coalesce(mm_pass, '') = '' then return null; end if;
  select value into st from public.platform_status where key = 'mobilemessage';
  st := coalesce(st, '{}'::jsonb);

  -- 1) The answer to last time's request.
  if (st ->> 'request_id') is not null then
    select status_code, content into resp from net._http_response where id = (st ->> 'request_id')::bigint;
    if found and resp.status_code = 200 then
      bal := nullif((resp.content::jsonb) ->> 'credit_balance', '')::int;
      if bal is not null then
        st := st || jsonb_build_object('credits', bal, 'checked_at', now());
        if nullif((resp.content::jsonb) ->> 'credit_price', '') is not null then
          st := st || jsonb_build_object('credit_price', ((resp.content::jsonb) ->> 'credit_price')::numeric);
        end if;
      end if;
    end if;
  end if;

  -- Texts that failed for lack of credit in the last 24 hours (ignoring ones before a text that went through).
  select count(*) into failed from public.notifications f
   where f.channel = 'sms' and f.sms_provider = 'mobilemessage' and f.status = 'failed' and f.error ilike '%insufficient credit%'
     and f.created_at > now() - interval '24 hours'
     and not exists (select 1 from public.notifications ok where ok.channel = 'sms' and ok.status = 'sent' and ok.created_at > f.created_at);
  st := st || jsonb_build_object('failed_credit_24h', failed);
  low := (st ->> 'credits') is not null and (st ->> 'credits')::int < public.mobilemessage_low_threshold();
  st := st || jsonb_build_object('low', low or failed > 0);

  -- 2) Alert Spannr admins (at most once every 12 hours while it stays low).
  if (low or failed > 0) and coalesce((st ->> 'alerted_at')::timestamptz, 'epoch') < now() - interval '12 hours' then
    msg := case when failed > 0 then failed || ' text' || case when failed = 1 then '' else 's' end || ' failed – Mobile Message is out of credit.'
                else 'Mobile Message credit is down to ' || (st ->> 'credits') || ' texts.' end
           || ' Top up so customer texts keep going out.';
    for a in select u.email, m.business_id from public.spannr_admins s join auth.users u on u.id = s.user_id
             left join public.members m on m.user_id = s.user_id loop
      if a.business_id is not null then
        perform public.push_to_business(a.business_id, 'Mobile Message credit low', msg, '/admin', true);
      end if;
    end loop;
    for a in select distinct u.email from public.spannr_admins s join auth.users u on u.id = s.user_id loop
      perform public.send_spannr_email(a.email, 'Spannr: Mobile Message credit low',
        '<p>' || msg || '</p><p><a href="https://app.mobilemessage.com.au/">Top up Mobile Message</a>. Turning on auto top-up stops this happening again.</p>',
        msg || E'\n\nTop up: https://app.mobilemessage.com.au/');
    end loop;
    st := st || jsonb_build_object('alerted_at', now());
  elsif not (low or failed > 0) then
    st := st - 'alerted_at';
  end if;

  -- 3) Ask again (the answer is read next run).
  select net.http_get(
    url := 'https://api.mobilemessage.com.au/v1/account',
    headers := jsonb_build_object('Authorization', 'Basic ' || replace(encode(convert_to(mm_user || ':' || mm_pass, 'UTF8'), 'base64'), E'\n', '')),
    timeout_milliseconds := 15000) into req;
  st := st || jsonb_build_object('request_id', req);

  insert into public.platform_status (key, value, updated_at) values ('mobilemessage', st, now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return st - 'request_id';
end $$;
revoke execute on function public.check_mobilemessage_credit() from public, anon, authenticated;

-- What the app shows Spannr admins: only the provider texts are going through now.
create or replace function public.spannr_alerts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare provider text := public.sms_provider();
begin
  if not public.is_spannr_admin() then return null; end if;
  if provider = 'mobilemessage' then
    return (select jsonb_build_object('mobilemessage', value - 'request_id' - 'alerted_at', 'threshold', public.mobilemessage_low_threshold())
              from public.platform_status where key = 'mobilemessage');
  end if;
  return (select jsonb_build_object('clicksend', value - 'request_id' - 'alerted_at', 'threshold', public.clicksend_low_threshold())
            from public.platform_status where key = 'clicksend');
end $$;
grant execute on function public.spannr_alerts() to authenticated;

-- A text the carrier couldn't deliver (Mobile Message status webhook → sms-inbound).
create or replace function public.sms_delivery_failed(p_ref text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_ref, '') !~ '^[0-9a-f-]{36}$' then return; end if;
  update public.notifications set status = 'failed', error = 'Not delivered to the phone (switched off, out of range or not a mobile)'
   where id = p_ref::uuid and channel = 'sms' and status = 'sent';
end $$;
revoke execute on function public.sms_delivery_failed(text) from public, anon, authenticated;

select cron.unschedule('spannr-mobilemessage-credit') where exists (select 1 from cron.job where jobname = 'spannr-mobilemessage-credit');
select cron.schedule('spannr-mobilemessage-credit', '*/15 * * * *', 'select public.check_mobilemessage_credit()');
