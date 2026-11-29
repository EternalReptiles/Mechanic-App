-- Trial tips: a few short emails across the 30-day trial (between the welcome email and the
-- "trial ending" emails), each tailored to what the business hasn't set up yet.
alter table public.businesses add column if not exists trial_tips jsonb not null default '{}'::jsonb;
alter table public.businesses add column if not exists trial_tips_off boolean not null default false;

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
    || '<p style="font-size:12px;color:#a1a1aa">You''re getting a few tips during your free trial. Rather not? Reply "no tips".</p>';
  local_now timestamp;
begin
  for r in
    select b.id, b.created_at, b.trial_tips,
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

    plain := regexp_replace(regexp_replace(body, '<li>', E'\n- ', 'g'), '<[^>]+>', '', 'g') || E'\n\nOpen Spannr: https://app.spannr.au';
    perform public.send_spannr_email(r.owner_email, subject, public.spannr_email_html(title, body || btn || sign), plain);
    update public.businesses set trial_tips = trial_tips || jsonb_build_object(step, now()) where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.trial_tips() from public, anon, authenticated;

select cron.unschedule('spannr-trial-tips') where exists (select 1 from cron.job where jobname = 'spannr-trial-tips');
select cron.schedule('spannr-trial-tips', '37 * * * *', 'select public.trial_tips()');
