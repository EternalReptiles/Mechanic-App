-- PDFs made in the phone app (quotes, invoices, reports, statements) so they can be opened in Safari to
-- print, save or share – the app's built-in browser can't print. Private; opened with a signed link.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 10485760, array['application/pdf'])
on conflict (id) do nothing;

drop policy if exists "members upload documents" on storage.objects;
create policy "members upload documents" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and public.is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "members read documents" on storage.objects;
create policy "members read documents" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and public.is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "members delete documents" on storage.objects;
create policy "members delete documents" on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and public.is_member(((storage.foldername(name))[1])::uuid));
