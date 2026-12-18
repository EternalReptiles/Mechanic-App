-- When a customer approves a quote or walk-around, the server adds the work to the job (apply_customer_approval).
-- A phone that had the job open could then save its older copy over the top (last write wins), and the
-- approved lines vanished. Now, if an incoming save is missing an approval the server already applied,
-- that approval is applied again onto the incoming copy.

-- The job data with one approved quote / walk-around applied, or null if there's nothing to apply.
create or replace function public.approval_job_data(p_data jsonb, w public.walkarounds) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  d jsonb := coalesce(w.decisions, '{}'::jsonb);
  outcome text;
  declined_ids jsonb := '[]'::jsonb;
  declined_titles text[] := '{}';
  approved_titles text[] := '{}';
  new_lines jsonb := coalesce(p_data -> 'lineItems', '[]'::jsonb);
  added jsonb := '[]'::jsonb;
  notes text := coalesce(p_data ->> 'workNotes', '');
  r jsonb; it jsonb; l jsonb;
begin
  if w.responded_at is null or w.kind not in ('quote', 'walkaround') then return null; end if;
  if coalesce(p_data -> 'appliedWalkarounds', '[]'::jsonb) ? w.id::text then return null; end if;

  if w.kind = 'quote' then
    outcome := d ->> 'outcome';
    if outcome is null or outcome = 'declined' then return null; end if;  -- declined quotes are handled by hand
    for r in select * from jsonb_array_elements(coalesce(w.content -> 'repairs', '[]'::jsonb)) loop
      if (d -> 'items' ->> (r ->> 'id')) = 'declined' then
        declined_ids := declined_ids || coalesce(r -> 'lineIds', '[]'::jsonb);
        declined_titles := declined_titles || (r ->> 'title');
      else
        approved_titles := approved_titles || (r ->> 'title');
      end if;
    end loop;
    if cardinality(approved_titles) = 0 then approved_titles := array[coalesce(nullif(w.content ->> 'title', ''), 'the quote')]; end if;
    select coalesce(jsonb_agg(x), '[]'::jsonb) into new_lines from jsonb_array_elements(new_lines) x where not (declined_ids ? (x ->> 'id'));
    if cardinality(declined_titles) > 0 then
      notes := trim(both E'\n' from notes || E'\n' || 'Recommended but declined by customer on '
        || to_char(w.responded_at at time zone 'Australia/Brisbane', 'DD/MM/YYYY') || ': ' || array_to_string(declined_titles, ', ') || '.');
    end if;
  else
    -- Video walk-around: add the lines of the items the customer said yes to.
    for it in select * from jsonb_array_elements(coalesce(w.content -> 'items', '[]'::jsonb)) loop
      if (d ->> (it ->> 'id')) = 'approved' then
        approved_titles := approved_titles || (it ->> 'title');
        for l in select * from jsonb_array_elements(coalesce(it -> 'lines', '[]'::jsonb)) loop
          added := added || jsonb_build_array(l || jsonb_build_object('id', gen_random_uuid()::text, 'repair', coalesce(nullif(l ->> 'repair', ''), it ->> 'title')));
        end loop;
      end if;
    end loop;
    if cardinality(approved_titles) = 0 then return null; end if;
    new_lines := new_lines || added;
  end if;

  return p_data
    || jsonb_build_object(
      'lineItems', new_lines,
      'workNotes', notes,
      'appliedWalkarounds', coalesce(p_data -> 'appliedWalkarounds', '[]'::jsonb) || to_jsonb(w.id::text),
      'approvedWork', jsonb_build_object('at', to_char(w.responded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'repairs', to_jsonb(approved_titles[1:6])))
    || case when p_data ->> 'status' = 'quote' then jsonb_build_object('status', 'scheduled') else '{}'::jsonb end
    || case when d ? 'preferredDate' and coalesce(p_data ->> 'scheduledStart', '') = ''
         then jsonb_build_object('preferredDate', d ->> 'preferredDate', 'preferredTime', coalesce(d ->> 'preferredTime', 'any'))
         else '{}'::jsonb end;
end $$;
revoke all on function public.approval_job_data(jsonb, public.walkarounds) from public, anon, authenticated;

create or replace function public.apply_customer_approval() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  j record;
  nd jsonb;
begin
  if old.responded_at is not null or new.responded_at is null or new.kind not in ('quote', 'walkaround') then return new; end if;
  select * into j from public.jobs where business_id = new.business_id and id = new.job_id and not deleted;
  if not found then return new; end if;
  nd := public.approval_job_data(j.data, new);
  if nd is null then return new; end if;
  update public.jobs set data = nd, updated_at = greatest(j.updated_at + 1, (extract(epoch from now()) * 1000)::bigint)
  where business_id = j.business_id and id = j.id;
  return new;
exception when others then
  -- Never block the customer's signature because of this.
  return new;
end $$;

-- An incoming save that has lost an approval the server applied gets it applied again.
create or replace function public.keep_applied_approvals() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  wid text;
  w public.walkarounds;
  nd jsonb;
begin
  if new.deleted or old.deleted then return new; end if;
  for wid in
    select x from jsonb_array_elements_text(coalesce(old.data -> 'appliedWalkarounds', '[]'::jsonb)) x
    where not coalesce(new.data -> 'appliedWalkarounds', '[]'::jsonb) ? x
  loop
    select * into w from public.walkarounds where id::text = wid and business_id = new.business_id and job_id = new.id;
    if not found then continue; end if;
    nd := public.approval_job_data(new.data, w);
    if nd is not null then new.data := nd; end if;
  end loop;
  return new;
exception when others then
  return new;
end $$;

drop trigger if exists jobs_keep_approvals on public.jobs;
-- Runs after jobs_guard (alphabetical), so stale saves that jobs_guard drops never get here.
create trigger jobs_keep_approvals before update on public.jobs
  for each row execute function public.keep_applied_approvals();
