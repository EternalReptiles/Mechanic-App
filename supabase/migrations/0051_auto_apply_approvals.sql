-- When a customer approves a quote (or picks items on a video walk-around), the job updates by itself:
-- declined repairs come off (and are noted), approved walk-around work goes on, the job is booked in,
-- and the technician's "Work to do" shows what was approved. Same result as the "Update job" button.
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
      || case when j.data ->> 'status' = 'quote' then jsonb_build_object('status', 'scheduled') else '{}'::jsonb end,
    updated_at = greatest(j.updated_at + 1, (extract(epoch from now()) * 1000)::bigint)
  where business_id = j.business_id and id = j.id;
  return new;
exception when others then
  -- Never block the customer's signature because of this.
  return new;
end $$;

drop trigger if exists apply_customer_approval on public.walkarounds;
create trigger apply_customer_approval after update of responded_at on public.walkarounds
  for each row execute function public.apply_customer_approval();
