-- Spam Act opt-outs:
--  * Customers can reply STOP to any text: automatic messages from that business are switched off for them.
--  * Service reminder and review request texts say "Reply STOP to opt out"; the emails have a one-click unsubscribe.
--  * Trial tip emails to Spannr users have a one-click unsubscribe link.
alter table public.businesses add column if not exists tips_token uuid not null default gen_random_uuid();

create or replace function public.sms_final_body(biz text, kind text, body text) returns text
language sql immutable set search_path = '' as $$
  select case when biz is not null and position(lower(biz) in lower(body)) = 0 then biz || ': ' || body else body end
    || case when kind in ('confirmation', 'reminder') then E'\nReply Y to confirm, C to cancel.'
            when kind in ('service_reminder', 'review_request') then E'\nReply STOP to opt out.'
            else '' end;
$$;

create or replace function public.notification_sms_est() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Marketing-type emails (service reminders, review requests) carry a one-click unsubscribe.
  if new.channel = 'email' and new.kind in ('service_reminder', 'review_request') and position('/unsubscribe/' in new.body) = 0 then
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

create or replace function public.receive_sms(p_from text, p_body text, p_custom text, p_provider_id text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  num text := coalesce(public.au_mobile(p_from), p_from);
  n_id uuid;
  n_biz uuid;
  n_job text;
  n_kind text;
  n_at timestamptz;
  answer text;
  tz text;
  first text;
  c_id text;
  c_name text;
  st jsonb;
  biz text;
  alert_to text;
  id_ uuid;
  who text;
begin
  if coalesce(trim(p_body), '') = '' then return null; end if;
  if coalesce(p_provider_id, '') <> '' and exists (select 1 from public.sms_inbound where provider_id = p_provider_id) then return null; end if;

  if coalesce(p_custom, '') ~ '^[0-9a-f-]{36}$' then
    select id, business_id, job_id, kind, booking_at into n_id, n_biz, n_job, n_kind, n_at from public.notifications where id = p_custom::uuid;
  end if;
  if n_id is null then
    select id, business_id, job_id, kind, booking_at into n_id, n_biz, n_job, n_kind, n_at from public.notifications
      where channel = 'sms' and to_address = num and created_at > now() - interval '90 days'
      order by created_at desc limit 1;
  end if;

  if n_biz is not null then
    select c.id, c.data ->> 'name' into c_id, c_name from public.customers c
      where c.business_id = n_biz and not c.deleted and public.au_mobile(c.data ->> 'phone') = num
      order by c.server_ts desc limit 1;
  end if;

  insert into public.sms_inbound (business_id, customer_id, job_id, notification_id, from_number, body, provider_id)
  values (n_biz, c_id, case when n_job like 'customer:%' or n_job like 'vehicle:%' then null else n_job end,
          n_id, num, trim(p_body), nullif(p_provider_id, ''))
  returning id into id_;

  -- STOP: no more automatic messages from this business (Spam Act opt-out). One confirmation text.
  if n_biz is not null and lower(trim(p_body)) ~ '^(stop|stop all|stop please|unsubscribe|opt out|optout|end|quit|cancel all)[\s.!]*$' then
    update public.customers set
      data = data || jsonb_build_object('noAutoMessages', true),
      updated_at = (extract(epoch from clock_timestamp()) * 1000)::bigint
    where business_id = n_biz and not deleted and public.au_mobile(data ->> 'phone') = num;
    select data into st from public.settings where business_id = n_biz and id = 'settings';
    biz := coalesce(nullif(st ->> 'businessName', ''), 'us');
    insert into public.notifications (business_id, job_id, kind, channel, booking_at, to_address, body)
    values (n_biz, coalesce(n_job, 'customer:' || coalesce(c_id, '')), 'message', 'sms', clock_timestamp(), num,
      'You won''t get any more automatic texts from ' || biz || '. To change your mind, just contact them.');
    perform public.send_notifications();
  end if;

  -- "Y" / "C" replies to a booking confirmation or reminder.
  if n_biz is not null and n_kind in ('confirmation', 'reminder') and n_job is not null then
    answer := case
      when lower(trim(p_body)) ~ '^(y|yes|yep|yeah|yes please|confirm|confirmed|ok|okay|👍)[\s.!]*$' then 'confirmed'
      when lower(trim(p_body)) ~ '^(c|cancel|n|no|cancel please)[\s.!]*$' then 'cancel'
      else null end;
    if answer is not null then
      update public.jobs set
        data = data || jsonb_build_object('customerReply', jsonb_build_object('answer', answer, 'at', now())),
        updated_at = (extract(epoch from clock_timestamp()) * 1000)::bigint
      where business_id = n_biz and id = n_job;
      select data into st from public.settings where business_id = n_biz and id = 'settings';
      biz := coalesce(nullif(st ->> 'businessName', ''), 'us');
      tz := coalesce(nullif(st ->> 'timezone', ''), 'Australia/Sydney');
      first := coalesce(nullif(split_part(trim(c_name), ' ', 1), ''), 'there');
      -- Text back to confirm we got it.
      insert into public.notifications (business_id, job_id, kind, channel, booking_at, to_address, body)
      values (n_biz, n_job, 'message', 'sms', clock_timestamp(), num,
        case when answer = 'confirmed'
          then 'Thanks ' || first || ', you''re confirmed' || coalesce(' for ' || to_char(n_at at time zone tz, 'FMDay FMDD Mon "at" FMHH12:MIam'), '') || '. See you then!'
          else 'Thanks ' || first || ', we''ve let ' || biz || ' know and they''ll be in touch to sort out a new time.' end);
      perform public.send_notifications();
      if answer = 'confirmed' then
        -- A simple "Y" doesn't need anyone's attention.
        update public.sms_inbound set read_at = now() where id = id_;
        return id_;
      end if;
    end if;
  end if;

  -- Let the business know straight away.
  if n_biz is not null then
    select data into st from public.settings where business_id = n_biz and id = 'settings';
    biz := coalesce(nullif(st ->> 'businessName', ''), 'your business');
    alert_to := coalesce(nullif(trim(st ->> 'email'), ''),
      (select m.email from public.members m where m.business_id = n_biz and m.role = 'owner' limit 1));
    who := coalesce(nullif(c_name, ''), regexp_replace(num, '^\+61', '0'));
    perform public.send_spannr_email(alert_to, case when answer = 'cancel' then who || ' wants to cancel or change their booking' else 'New text from ' || who end,
      public.spannr_email_html('💬 ' || public.html_escape(who) || ' replied',
        '<p style="font-size:16px;background:#f4f4f5;border-radius:10px;padding:14px 16px">' || replace(public.html_escape(trim(p_body)), E'\n', '<br>') || '</p>'
        || '<p>Reply from the customer''s page or job in Spannr – the message goes from ' || public.html_escape(biz) || '.</p>'
        || '<p style="margin:20px 0"><a href="https://app.spannr.au/messages" style="display:inline-block;background:#f59e0b;color:#0f172a;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:8px">Open messages</a></p>'),
      who || ' replied: ' || trim(p_body) || E'\n\nOpen Spannr to reply: https://app.spannr.au/messages');
  end if;
  return id_;
end $$;

create or replace function public.trial_tips() returns int
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  n int := 0;
  step text;
  days numeric;
  st jsonb;
  ncust int;
  njobs int;
  card boolean;
  subject text;
  title text;
  body text;
  plain text;
  btn text := '<p style="margin:20px 0"><a href="https://app.spannr.au" style="display:inline-block;background:#f59e0b;color:#0f172a;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:8px">Open Spannr</a></p>';
  sign text := '<p>Any questions, just reply – it comes straight to us.</p><p>Cheers,<br>The Spannr team</p>'
    || '<p style="font-size:12px;color:#a1a1aa">You''re getting a few tips during your free trial. Rather not? <a href="https://app.spannr.au/unsubscribe/{unsub}" style="color:#a1a1aa">Unsubscribe</a> or reply "no tips".</p>';
  local_now timestamp;
begin
  for r in
    select b.id, b.created_at, b.trial_tips, b.tips_token,
      (select m.email from public.members m where m.business_id = b.id and m.role = 'owner' order by m.created_at limit 1) as owner_email,
      coalesce(nullif(s.data ->> 'timezone', ''), 'Australia/Brisbane') as tz, s.data as sd
    from public.businesses b
    left join public.settings s on s.business_id = b.id and s.id = 'settings' and not s.deleted
    where b.plan is null and not b.complimentary and b.closed_at is null and not b.trial_tips_off
      and b.trial_ends_at > now() + interval '8 days'
      and b.created_at > now() - interval '30 days'
  loop
    if r.owner_email is null then continue; end if;
    -- Daytime only (9am–5pm their time), so tips arrive when people read them.
    local_now := now() at time zone r.tz;
    if local_now::time < time '09:00' or local_now::time >= time '17:00' then continue; end if;

    days := extract(epoch from now() - r.created_at) / 86400;
    step := case
      when days >= 14 and not (r.trial_tips ? 'd14') then 'd14'
      when days >= 9 and days < 14 and not (r.trial_tips ? 'd9') then 'd9'
      when days >= 5 and days < 9 and not (r.trial_tips ? 'd5') then 'd5'
      when days >= 2 and days < 5 and not (r.trial_tips ? 'd2') then 'd2'
      else null end;
    if step is null then continue; end if;

    select count(*) into ncust from public.customers c where c.business_id = r.id and not c.deleted;
    select count(*) into njobs from public.jobs j where j.business_id = r.id and not j.deleted;
    select exists (select 1 from public.stripe_accounts a where a.business_id = r.id and a.card_payments_status = 'active') into card;
    st := coalesce(r.sd -> 'notify', '{}'::jsonb);

    if step = 'd2' then
      if ncust < 5 then
        subject := 'Bring your customers across in 2 minutes';
        title := 'Bring your customers across';
        body := '<p>Hi there,</p><p>Spannr is most useful once your customers and their cars are in it. You don''t need to type them in:</p>'
          || '<ul><li><strong>Coming from ServiceM8?</strong> Export your Client List and Job List from ServiceM8''s reports, then use <strong>Settings → Import from ServiceM8</strong>. Customers, cars and past jobs come across – and next service dates are worked out for you.</li>'
          || '<li><strong>A spreadsheet or another system?</strong> Save it as a CSV and use the same import.</li>'
          || '<li><strong>Starting fresh?</strong> Customers are added as you book jobs.</li></ul>'
          || '<p>While you''re in Settings, add your labour rate and common parts to the <strong>Price list</strong> – quotes become a few taps.</p>';
      else
        subject := 'Your first job in Spannr, start to finish';
        title := 'Your first job, start to finish';
        body := '<p>Hi there,</p><p>Your customers are in – nice. Here''s the quickest way to run a job:</p>'
          || '<ol><li><strong>+ New job</strong> → pick the customer and car → set the time → <strong>📅 Book job</strong>.</li>'
          || '<li>On the day: <strong>Arrived – start job</strong>, fill in the checklist and the vehicle inspection.</li>'
          || '<li>Billing tab: add labour and parts (or scan the supplier''s invoice), then send the invoice.</li></ol>';
      end if;
    elsif step = 'd5' then
      if not coalesce((st ->> 'confirmEnabled')::boolean, false) then
        subject := 'Stop chasing customers – let Spannr text them';
        title := 'Let Spannr do the texting';
        body := '<p>Hi there,</p><p>Turn on <strong>Settings → Automatic messages</strong> and Spannr will:</p>'
          || '<ul><li>text a <strong>booking confirmation</strong> as soon as you book a job,</li>'
          || '<li>send a <strong>reminder</strong> the day before (customers reply Y to confirm or C to cancel),</li>'
          || '<li>text customers when their <strong>service is due</strong>, with your booking link,</li>'
          || '<li>follow up <strong>unanswered quotes</strong> and <strong>unpaid invoices</strong>.</li></ul>'
          || '<p>It''s the setting that saves the most phone time.</p>';
      else
        subject := 'Win more work: send the quote with a video';
        title := 'Send the quote with a video';
        body := '<p>Hi there,</p><p>Customers say yes more often when they can <em>see</em> the problem. On a job:</p>'
          || '<ol><li>Do the <strong>vehicle inspection</strong> (Inspection tab) – brakes, tyres, battery and more.</li>'
          || '<li>Tap <strong>AI quote</strong> to turn the findings into a quote, or add lines yourself.</li>'
          || '<li>Billing tab → <strong>Send quote to approve</strong> with a quick video and the inspection results.</li></ol>'
          || '<p>The customer watches the video, approves and signs on their phone – and you see it straight away.</p>';
      end if;
    elsif step = 'd9' then
      if not card then
        subject := 'Get paid on the spot';
        title := 'Get paid on the spot';
        body := '<p>Hi there,</p><p>Connect <strong>Settings → Card payments</strong> (Stripe – about 5 minutes) and every invoice gets a <strong>Pay now</strong> link: card, Apple Pay or Google Pay. The job is marked paid by itself when they pay.</p>'
          || '<p>Already have a Stripe account? You can link it instead of making a new one.</p>'
          || '<p>Pair it with <strong>unpaid invoice reminders</strong> (Settings → Automatic messages) and you''ll spend a lot less time chasing money.</p>';
      else
        subject := 'See what each job really makes';
        title := 'See what each job really makes';
        body := '<p>Hi there,</p><p>On a job''s Billing tab, tap <strong>📷 Scan a parts invoice</strong> and photograph the Repco or Burson receipt. Spannr reads the parts and what you paid, adds your markup and puts them on the job.</p>'
          || '<p>You''ll see the <strong>profit on every job</strong>, and in <strong>Reports</strong> your gross profit for the month.</p>';
      end if;
    else
      if njobs < 3 then
        subject := 'Need a hand getting set up?';
        title := 'Need a hand?';
        body := '<p>Hi there,</p><p>You''re two weeks into your trial and Spannr isn''t really being used yet – that''s fine, life''s busy. If something didn''t make sense or didn''t fit how you work, <strong>reply and tell us</strong>. We''ll help you set it up, or fix it.</p>'
          || '<p>The fastest start: import your customers (Settings → Import from ServiceM8), then book your next job with <strong>+ New job</strong>.</p>';
      else
        subject := 'A few things you might not have found yet';
        title := 'A few handy extras';
        body := '<p>Hi there,</p><p>Two weeks in – here are a few things people often miss:</p>'
          || '<ul><li><strong>Work done templates</strong> (Settings) – your usual wording for a logbook service, filled in with the odometer, brake readings and next service.</li>'
          || '<li><strong>Customer pages</strong> – send a customer their own page with their cars, service history and invoices.</li>'
          || '<li><strong>Technician app</strong> – invite your techs (Settings → Team). They see just their jobs, and you see their updates live.</li>'
          || '<li><strong>Refer a mechanic</strong> – give a month, get a month free.</li></ul>';
      end if;
    end if;

    plain := regexp_replace(regexp_replace(body, '<li>', E'\n- ', 'g'), '<[^>]+>', '', 'g') || E'\n\nOpen Spannr: https://app.spannr.au\n\nUnsubscribe from tips: https://app.spannr.au/unsubscribe/' || r.tips_token::text;
    perform public.send_spannr_email(r.owner_email, subject, public.spannr_email_html(title, body || btn || replace(sign, '{unsub}', r.tips_token::text)), plain);
    update public.businesses set trial_tips = trial_tips || jsonb_build_object(step, now()) where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- One-click unsubscribe from a link (no sign-in). The token is a customer email's notification id,
-- or a business's trial-tips token.
create or replace function public.unsubscribe(p_token uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  n record;
  biz text;
begin
  select id, business_id, channel, to_address into n from public.notifications where id = p_token;
  if found then
    update public.customers set
      data = data || jsonb_build_object('noAutoMessages', true),
      updated_at = (extract(epoch from clock_timestamp()) * 1000)::bigint
    where business_id = n.business_id and not deleted
      and (lower(trim(data ->> 'email')) = lower(trim(n.to_address)) or public.au_mobile(data ->> 'phone') = n.to_address);
    select coalesce(nullif(s.data ->> 'businessName', ''), 'this business') into biz from public.settings s where s.business_id = n.business_id and s.id = 'settings';
    return jsonb_build_object('ok', true, 'what', 'automatic messages from ' || coalesce(biz, 'this business'));
  end if;
  update public.businesses set trial_tips_off = true where tips_token = p_token;
  if found then return jsonb_build_object('ok', true, 'what', 'Spannr trial tips'); end if;
  return jsonb_build_object('ok', false);
end $$;
revoke execute on function public.unsubscribe(uuid) from public;
grant execute on function public.unsubscribe(uuid) to anon, authenticated;
