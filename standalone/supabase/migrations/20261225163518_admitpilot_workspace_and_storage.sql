create table public.admitpilot_workspaces (
  owner uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null,
  revision integer not null check (revision >= 1),
  constraint admitpilot_workspace_shape check (
    jsonb_typeof(data) = 'object' and
    data ?& array['applications','tasks','expenses','scholarships','documents','notes','profile'] and
    jsonb_typeof(data->'applications') = 'array' and
    jsonb_typeof(data->'tasks') = 'array' and
    jsonb_typeof(data->'expenses') = 'array' and
    jsonb_typeof(data->'scholarships') = 'array' and
    jsonb_typeof(data->'documents') = 'array' and
    jsonb_typeof(data->'notes') = 'array' and
    jsonb_typeof(data->'profile') = 'object' and
    octet_length(data::text) <= 2000000
  )
);
alter table public.admitpilot_workspaces enable row level security;
revoke all on public.admitpilot_workspaces from anon, authenticated;
grant select, insert, update on public.admitpilot_workspaces to authenticated;
create policy admitpilot_read_own on public.admitpilot_workspaces for select to authenticated using (owner = (select auth.uid()));
create policy admitpilot_insert_own on public.admitpilot_workspaces for insert to authenticated with check (owner = (select auth.uid()) and revision = 1);
create policy admitpilot_update_own on public.admitpilot_workspaces for update to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit)
values ('admitpilot-documents','admitpilot-documents',false,10000000);
create policy admitpilot_document_upload on storage.objects for insert to authenticated with check (
 bucket_id = 'admitpilot-documents' and (storage.foldername(name))[1] = (select auth.uid())::text
);
create policy admitpilot_document_read on storage.objects for select to authenticated using (
 bucket_id = 'admitpilot-documents' and (storage.foldername(name))[1] = (select auth.uid())::text and owner_id = (select auth.uid())::text
);
create policy admitpilot_document_delete on storage.objects for delete to authenticated using (
 bucket_id = 'admitpilot-documents' and (storage.foldername(name))[1] = (select auth.uid())::text and owner_id = (select auth.uid())::text
);

