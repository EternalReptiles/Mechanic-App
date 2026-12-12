-- Walk-around videos are private: customers watch through a short-lived signed URL that the
-- walk-video function hands out only while their link is valid.
update storage.buckets set public = false where id = 'walkaround-videos';

-- For the walk-video function (service role only): the video of a link that hasn't expired.
create or replace function public.walk_video_path(p_token text) returns text
language sql stable security definer set search_path = '' as $$
  select w.video_path from public.walkarounds w where w.token = p_token and w.expires_at > now();
$$;
revoke execute on function public.walk_video_path(text) from public, anon, authenticated;
grant execute on function public.walk_video_path(text) to service_role;
