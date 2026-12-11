-- Quotes for jobs that aren't booked yet ask the customer when they'd like the work done.
-- The date is saved with their answer, put on the job, and included in the business's notification.
create or replace function public.respond_walkaround(
  p_token text, p_decisions jsonb, p_name text, p_signature text, p_agree_terms boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w public.walkarounds;
  item jsonb;
  d text;
  total numeric := 0;
  n_yes int := 0;
  n_all int := 0;
  items jsonb := '{}'::jsonb;
  agreeing boolean := true;
  has_terms boolean;
  orig_decisions jsonb := p_decisions;
  pref_date date;
  pref_time text;
  headers json := nullif(current_setting('request.headers', true), '')::json;
begin
  select * into w from public.walkarounds where token = p_token for update;
  if not found then raise exception 'This link is not valid'; end if;
  if w.responded_at is not null then raise exception 'You have already responded to this request'; end if;
  if w.expires_at < now() then raise exception 'This link has expired – please contact the business'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Please type your name'; end if;
  if coalesce(p_signature, '') not like 'data:image/png;base64,%' or length(p_signature) > 400000 then
    raise exception 'Please sign in the box';
  end if;

  if w.kind = 'walkaround' then
    for item in select * from jsonb_array_elements(w.content -> 'items') loop
      d := p_decisions ->> (item ->> 'id');
      if d is null or d not in ('approved', 'declined') then
        raise exception 'Please choose Yes or No for every item';
      end if;
      if d = 'approved' then total := total + coalesce((item ->> 'total')::numeric, 0); end if;
    end loop;

  elsif w.kind = 'quote' and jsonb_array_length(coalesce(w.content -> 'repairs', '[]'::jsonb)) >= 2 then
    -- Choose per repair
    for item in select * from jsonb_array_elements(w.content -> 'repairs') loop
      d := p_decisions -> 'items' ->> (item ->> 'id');
      if d is null or d not in ('approved', 'declined') then
        raise exception 'Please choose Yes or No for every repair';
      end if;
      n_all := n_all + 1;
      items := items || jsonb_build_object(item ->> 'id', d);
      if d = 'approved' then
        n_yes := n_yes + 1;
        total := total + coalesce((item ->> 'total')::numeric, 0);
      end if;
    end loop;
    agreeing := n_yes > 0;
    p_decisions := jsonb_build_object(
      'outcome', case when n_yes = n_all then 'approved' when n_yes = 0 then 'declined' else 'partial' end,
      'reason', left(trim(coalesce(p_decisions ->> 'reason', '')), 500),
      'items', items);

  elsif w.kind = 'quote' then
    d := coalesce(p_decisions ->> 'outcome', '');
    if d not in ('approved', 'declined') then raise exception 'Please choose Approve or Decline'; end if;
    if d = 'declined' then
      agreeing := false;
      total := 0;
      p_decisions := jsonb_build_object('outcome', 'declined', 'reason', left(trim(coalesce(p_decisions ->> 'reason', '')), 500));
    else
      total := coalesce((w.content ->> 'total')::numeric, 0);
      p_decisions := jsonb_build_object('outcome', 'approved');
    end if;

  else
    total := coalesce((w.content ->> 'total')::numeric, 0);
    p_decisions := null;
  end if;

  -- When the customer would like the work done (optional, quotes they approved).
  if w.kind = 'quote' and coalesce(p_decisions ->> 'outcome', '') <> 'declined' and coalesce(w.content ->> 'askDate', '') = 'true' then
    begin
      pref_date := nullif(orig_decisions ->> 'preferredDate', '')::date;
    exception when others then pref_date := null;
    end;
    if pref_date is not null and pref_date > current_date and pref_date < current_date + 366 then
      pref_time := case when orig_decisions ->> 'preferredTime' in ('morning', 'afternoon') then orig_decisions ->> 'preferredTime' else 'any' end;
      p_decisions := p_decisions || jsonb_build_object('preferredDate', to_char(pref_date, 'YYYY-MM-DD'), 'preferredTime', pref_time);
    end if;
  end if;

  has_terms := coalesce(trim(w.content ->> 'terms'), '') <> '';
  if agreeing and has_terms and not coalesce(p_agree_terms, false) then
    raise exception 'Please tick the box to agree to the terms and conditions';
  end if;

  update public.walkarounds set
    responded_at = now(),
    decisions = p_decisions,
    approved_total = total,
    signed_name = left(trim(p_name), 200),
    signature = p_signature,
    terms_agreed = agreeing and has_terms and coalesce(p_agree_terms, false),
    signer_ip = left(split_part(coalesce(headers ->> 'x-forwarded-for', ''), ',', 1), 100),
    signer_user_agent = left(coalesce(headers ->> 'user-agent', ''), 500)
  where id = w.id;
  return jsonb_build_object('approved_total', total, 'responded_at', now());
end $$;

create or replace function public.apply_customer_approval() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  j record;
  d jsonb;
  outcome text;
  declined_ids jsonb := '[]'::jsonb;
  declined_titles text[] := '{}';
  approved_titles text[] := '{}';
  new_lines jsonb;
  added jsonb := '[]'::jsonb;
  notes text;
  r jsonb;
  it jsonb;
  l jsonb;
begin
  if old.responded_at is not null or new.responded_at is null or new.kind not in ('quote', 'walkaround') then return new; end if;
  select * into j from public.jobs where business_id = new.business_id and id = new.job_id and not deleted;
  if not found then return new; end if;
  if coalesce(j.data -> 'appliedWalkarounds', '[]'::jsonb) ? new.id::text then return new; end if;
  d := coalesce(new.decisions, '{}'::jsonb);
  new_lines := coalesce(j.data -> 'lineItems', '[]'::jsonb);
  notes := coalesce(j.data ->> 'workNotes', '');

  if new.kind = 'quote' then
    outcome := d ->> 'outcome';
    if outcome is null or outcome = 'declined' then return new; end if;  -- declined quotes are handled by hand
    for r in select * from jsonb_array_elements(coalesce(new.content -> 'repairs', '[]'::jsonb)) loop
      if (d -> 'items' ->> (r ->> 'id')) = 'declined' then
        declined_ids := declined_ids || coalesce(r -> 'lineIds', '[]'::jsonb);
        declined_titles := declined_titles || (r ->> 'title');
      else
        approved_titles := approved_titles || (r ->> 'title');
      end if;
    end loop;
    if cardinality(approved_titles) = 0 then approved_titles := array[coalesce(nullif(new.content ->> 'title', ''), 'the quote')]; end if;
    select coalesce(jsonb_agg(x), '[]'::jsonb) into new_lines from jsonb_array_elements(new_lines) x where not (declined_ids ? (x ->> 'id'));
    if cardinality(declined_titles) > 0 then
      notes := trim(both E'\n' from notes || E'\n' || 'Recommended but declined by customer on '
        || to_char(new.responded_at at time zone 'Australia/Brisbane', 'DD/MM/YYYY') || ': ' || array_to_string(declined_titles, ', ') || '.');
    end if;
  else
    -- Video walk-around: add the lines of the items the customer said yes to.
    for it in select * from jsonb_array_elements(coalesce(new.content -> 'items', '[]'::jsonb)) loop
      if (d ->> (it ->> 'id')) = 'approved' then
        approved_titles := approved_titles || (it ->> 'title');
        for l in select * from jsonb_array_elements(coalesce(it -> 'lines', '[]'::jsonb)) loop
          added := added || jsonb_build_array(l || jsonb_build_object('id', gen_random_uuid()::text, 'repair', coalesce(nullif(l ->> 'repair', ''), it ->> 'title')));
        end loop;
      end if;
    end loop;
    if cardinality(approved_titles) = 0 then return new; end if;
    new_lines := new_lines || added;
  end if;

  update public.jobs set
    data = j.data
      || jsonb_build_object(
        'lineItems', new_lines,
        'workNotes', notes,
        'appliedWalkarounds', coalesce(j.data -> 'appliedWalkarounds', '[]'::jsonb) || to_jsonb(new.id::text),
        'approvedWork', jsonb_build_object('at', to_char(new.responded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'repairs', to_jsonb(approved_titles[1:6])))
      || case when j.data ->> 'status' = 'quote' then jsonb_build_object('status', 'scheduled') else '{}'::jsonb end
      || case when d ? 'preferredDate' and coalesce(j.data ->> 'scheduledStart', '') = ''
           then jsonb_build_object('preferredDate', d ->> 'preferredDate', 'preferredTime', coalesce(d ->> 'preferredTime', 'any'))
           else '{}'::jsonb end,
    updated_at = greatest(j.updated_at + 1, (extract(epoch from now()) * 1000)::bigint)
  where business_id = j.business_id and id = j.id;
  return new;
exception when others then
  -- Never block the customer's signature because of this.
  return new;
end $$;

create or replace function public.push_customer_response() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  who text := coalesce(nullif(split_part(trim(coalesce(new.signed_name, '')), ' ', 1), ''), 'Your customer');
  amt text := '$' || to_char(coalesce(new.approved_total, 0), 'FM999,990.00');
  outcome text := coalesce(new.decisions ->> 'outcome', '');
  title text;
  body text;
begin
  if old.responded_at is not null or new.responded_at is null then return null; end if;
  if new.kind = 'quote' then
    title := case outcome when 'declined' then 'Quote declined' when 'partial' then 'Quote partly approved' else 'Quote approved' end;
    body := case outcome
      when 'declined' then who || ' declined the quote' || coalesce(': ' || nullif(new.decisions ->> 'reason', ''), '.')
      when 'partial' then who || ' approved some of the repairs (' || amt || '). Open the job to book it in.'
      else who || ' approved the quote (' || amt || '). Open the job to book it in.' end;
  elsif new.kind = 'completion' then
    title := 'Job signed off';
    body := who || ' signed off the finished job (' || amt || ').';
  else
    title := 'Walk-around answered';
    body := who || ' responded to your video' || case when coalesce(new.approved_total, 0) > 0 then ' – approved ' || amt || ' of work.' else '.' end;
  end if;
  if new.kind = 'quote' and new.decisions ? 'preferredDate' then
    body := replace(body, ' Open the job to book it in.', '') || ' They''d like '
      || trim(to_char((new.decisions ->> 'preferredDate')::date, 'Dy FMDD Mon'))
      || case new.decisions ->> 'preferredTime' when 'morning' then ' (morning)' when 'afternoon' then ' (afternoon)' else '' end
      || ' – open the job to book it in.';
  end if;
  perform public.push_to_business(new.business_id, title, body, '/jobs/' || new.job_id, false);
  return null;
end $$;
