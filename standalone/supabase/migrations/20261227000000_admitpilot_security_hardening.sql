-- AdmitPilot standalone security hardening (2026-12-27)
--
-- Backwards compatible: this migration never deletes or resets existing rows.
-- It adds:
--   1. Server-side workspace business validation + revision/owner enforcement.
--   2. Re-asserted row-level security with column-level write grants.
--   3. Storage bucket limits, strict object path/owner policies and a storage
--      quota/type/size trigger for the private `admitpilot-documents` bucket.
--
-- Apply with `supabase db push` or paste into the Supabase SQL editor after the
-- initial migration `20261225163518_admitpilot_workspace_and_storage.sql`.

-- ---------------------------------------------------------------------------
-- 1. Generic JSON field validators
-- ---------------------------------------------------------------------------

create or replace function public.admitpilot_optional_string(
  p_obj jsonb,
  p_field text,
  p_max integer
) returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v jsonb;
begin
  v := p_obj -> p_field;
  if v is null or jsonb_typeof(v) = 'null' then
    return null;
  end if;
  if jsonb_typeof(v) <> 'string' then
    raise exception 'field "%" must be a string', p_field using errcode = '23514';
  end if;
  if char_length(v #>> '{}') > p_max then
    raise exception 'field "%" is too long', p_field using errcode = '23514';
  end if;
  return v #>> '{}';
end;
$$;

create or replace function public.admitpilot_check_enum(
  p_obj jsonb,
  p_field text,
  p_allowed text[]
) returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text;
begin
  v := public.admitpilot_optional_string(p_obj, p_field, 100);
  if v is not null and v <> '' and not (v = any(p_allowed)) then
    raise exception 'field "%" has an unsupported value', p_field using errcode = '23514';
  end if;
end;
$$;

create or replace function public.admitpilot_check_number(
  p_obj jsonb,
  p_field text,
  p_min numeric,
  p_max numeric
) returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text;
  n numeric;
begin
  v := public.admitpilot_optional_string(p_obj, p_field, 40);
  if v is null or v = '' then
    return null;
  end if;
  if v !~ '^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)$' then
    raise exception 'field "%" must be a non-negative number', p_field using errcode = '23514';
  end if;
  n := v::numeric;
  if n < p_min or n > p_max then
    raise exception 'field "%" is out of the allowed range', p_field using errcode = '23514';
  end if;
  return n;
end;
$$;

create or replace function public.admitpilot_check_date(
  p_obj jsonb,
  p_field text
) returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text;
  d date;
begin
  v := public.admitpilot_optional_string(p_obj, p_field, 10);
  if v is null or v = '' then
    return;
  end if;
  if v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'field "%" must be a YYYY-MM-DD date', p_field using errcode = '23514';
  end if;
  begin
    d := to_date(v, 'YYYY-MM-DD');
  exception when others then
    raise exception 'field "%" must be a valid date', p_field using errcode = '23514';
  end;
  if to_char(d, 'YYYY-MM-DD') <> v or extract(year from d) < 1900 or extract(year from d) > 2100 then
    raise exception 'field "%" must be a valid date', p_field using errcode = '23514';
  end if;
end;
$$;

create or replace function public.admitpilot_check_url(
  p_obj jsonb,
  p_field text
) returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text;
begin
  v := public.admitpilot_optional_string(p_obj, p_field, 2048);
  if v is null or v = '' then
    return;
  end if;
  -- Only http(s) URLs without embedded credentials are accepted.
  if v !~* '^https?://[^[:space:]]+$' or v ~* '^https?://[^/]*@' then
    raise exception 'field "%" must be a valid http(s) URL', p_field using errcode = '23514';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Workspace business validation
-- ---------------------------------------------------------------------------

create or replace function public.admitpilot_validate_workspace_data(p_data jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  c_currencies text[] := array['USD', 'CAD', 'EUR', 'GBP', 'INR', 'AUD'];
  c_application_statuses text[] := array[
    'Shortlisted', 'Preparing', 'Submitted', 'Under review', 'Admitted',
    'Waitlisted', 'Rejected', 'Enrolled', 'Withdrawn'
  ];
  c_task_statuses text[] := array['To do', 'In progress', 'Done'];
  c_expense_statuses text[] := array['Planned', 'Paid', 'Waived'];
  c_expense_categories text[] := array[
    'Application fee', 'Credential evaluation', 'Test', 'Tuition deposit', 'Visa', 'Other'
  ];
  c_scholarship_statuses text[] := array['Researching', 'Preparing', 'Applied', 'Awarded', 'Not awarded'];
  c_document_statuses text[] := array['Needed', 'Draft', 'Ready', 'Submitted'];
  c_document_categories text[] := array[
    'SOP', 'LOR', 'Transcript', 'Resume', 'IELTS', 'MOI', 'WES', 'Passport', 'Other'
  ];
  c_moi boolean;
  v_key text;
  v_limit integer;
  v_count integer;
  v_record jsonb;
  v_idx integer;
  v_id text;
  v_title text;
  v_ids text[];
  v_app_ids text[];
  v_file_ids text[];
  v_text text;
  v_tag text;
  v_number numeric;
  v_scale text;
  v_file_id text;
  v_file_name text;
  v_file_size text;
  v_has_file boolean;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'workspace data must be a JSON object' using errcode = '23514';
  end if;
  if octet_length(p_data::text) > 2000000 then
    raise exception 'workspace data is too large' using errcode = '23514';
  end if;
  if exists (
    select 1
    from jsonb_object_keys(p_data) as k(key)
    where k.key not in ('applications', 'tasks', 'expenses', 'scholarships', 'documents', 'notes', 'profile')
  ) then
    raise exception 'workspace contains an unexpected top-level field' using errcode = '23514';
  end if;

  for v_key, v_limit in
    select t.k, t.l
    from (values
      ('applications', 300),
      ('tasks', 1500),
      ('expenses', 1000),
      ('scholarships', 500),
      ('documents', 500),
      ('notes', 500)
    ) as t(k, l)
  loop
    if not (p_data ? v_key) or jsonb_typeof(p_data -> v_key) <> 'array' then
      raise exception 'workspace field "%" must be an array', v_key using errcode = '23514';
    end if;
    v_count := jsonb_array_length(p_data -> v_key);
    if v_count > v_limit then
      raise exception 'workspace field "%" exceeds the maximum of % records', v_key, v_limit
        using errcode = '23514';
    end if;
  end loop;

  if not (p_data ? 'profile') or jsonb_typeof(p_data -> 'profile') <> 'object' then
    raise exception 'workspace profile must be an object' using errcode = '23514';
  end if;

  v_app_ids := array[]::text[];
  v_file_ids := array[]::text[];

  for v_key in
    select unnest(array['applications', 'tasks', 'expenses', 'scholarships', 'documents', 'notes'])
  loop
    v_ids := array[]::text[];
    v_idx := -1;
    for v_record in select value from jsonb_array_elements(p_data -> v_key) loop
      v_idx := v_idx + 1;
      if jsonb_typeof(v_record) <> 'object' then
        raise exception 'workspace %[%] must be an object', v_key, v_idx using errcode = '23514';
      end if;

      -- Identity and uniqueness for every record type.
      v_id := public.admitpilot_optional_string(v_record, 'id', 100);
      if v_id is null or v_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]*$' then
        raise exception 'workspace %[%] has an invalid id', v_key, v_idx using errcode = '23514';
      end if;
      if v_id = any(v_ids) then
        raise exception 'workspace %[%] has a duplicate id', v_key, v_idx using errcode = '23514';
      end if;
      v_ids := array_append(v_ids, v_id);

      v_title := public.admitpilot_optional_string(v_record, 'title', 300);
      if v_title is null or btrim(v_title) = '' then
        raise exception 'workspace %[%] requires a title', v_key, v_idx using errcode = '23514';
      end if;

      begin
        if v_key = 'applications' then
          v_app_ids := array_append(v_app_ids, v_id);
          perform public.admitpilot_optional_string(v_record, 'program', 500);
          perform public.admitpilot_optional_string(v_record, 'country', 500);
          perform public.admitpilot_optional_string(v_record, 'intake', 500);
          perform public.admitpilot_optional_string(v_record, 'englishExemptionCountries', 2000);
          perform public.admitpilot_optional_string(v_record, 'prerequisiteDetails', 20000);
          perform public.admitpilot_optional_string(v_record, 'details', 20000);
          perform public.admitpilot_check_enum(v_record, 'status', c_application_statuses);
          perform public.admitpilot_check_enum(v_record, 'currency', c_currencies);
          perform public.admitpilot_check_enum(v_record, 'gpaScale', array['10', '4']);
          perform public.admitpilot_check_enum(v_record, 'moiWaiver', array['Unknown', 'Accepted', 'Not accepted']);
          perform public.admitpilot_check_enum(v_record, 'englishExemption', array['Unknown', 'Available', 'Not available']);
          perform public.admitpilot_check_enum(v_record, 'gre', array['Unknown', 'Not required', 'Optional', 'Required']);
          perform public.admitpilot_check_enum(v_record, 'wes', array['Unknown', 'Not required', 'Required', 'After admission']);
          perform public.admitpilot_check_enum(v_record, 'prerequisiteRequired', array['Unknown', 'Not required', 'Required']);
          perform public.admitpilot_check_date(v_record, 'due');
          perform public.admitpilot_check_date(v_record, 'decision');
          perform public.admitpilot_check_date(v_record, 'verified');
          perform public.admitpilot_check_number(v_record, 'fee', 0, 1000000000000);
          perform public.admitpilot_check_number(v_record, 'tuition', 0, 1000000000000);
          v_number := public.admitpilot_check_number(v_record, 'minGpa', 0, 10);
          perform public.admitpilot_check_number(v_record, 'minIelts', 0, 9);
          perform public.admitpilot_check_number(v_record, 'minIeltsListening', 0, 9);
          perform public.admitpilot_check_number(v_record, 'minIeltsReading', 0, 9);
          perform public.admitpilot_check_number(v_record, 'minIeltsWriting', 0, 9);
          perform public.admitpilot_check_number(v_record, 'minIeltsSpeaking', 0, 9);
          perform public.admitpilot_check_number(v_record, 'minToefl', 0, 120);
          perform public.admitpilot_check_number(v_record, 'minDuolingo', 0, 160);
          perform public.admitpilot_check_url(v_record, 'source');
          if public.admitpilot_optional_string(v_record, 'gpaScale', 10) = '4'
             and v_number is not null and v_number > 4 then
            raise exception 'minimum GPA cannot exceed 4.0 on a 4.0 scale' using errcode = '23514';
          end if;

        elsif v_key = 'tasks' then
          perform public.admitpilot_optional_string(v_record, 'application', 100);
          perform public.admitpilot_optional_string(v_record, 'details', 20000);
          perform public.admitpilot_check_enum(v_record, 'status', c_task_statuses);
          perform public.admitpilot_check_date(v_record, 'due');

        elsif v_key = 'expenses' then
          perform public.admitpilot_optional_string(v_record, 'application', 100);
          perform public.admitpilot_check_enum(v_record, 'currency', c_currencies);
          perform public.admitpilot_check_enum(v_record, 'category', c_expense_categories);
          perform public.admitpilot_check_enum(v_record, 'status', c_expense_statuses);
          perform public.admitpilot_check_date(v_record, 'due');
          perform public.admitpilot_check_number(v_record, 'amount', 0, 1000000000000);

        elsif v_key = 'scholarships' then
          perform public.admitpilot_optional_string(v_record, 'application', 100);
          perform public.admitpilot_optional_string(v_record, 'details', 20000);
          perform public.admitpilot_check_enum(v_record, 'currency', c_currencies);
          perform public.admitpilot_check_enum(v_record, 'status', c_scholarship_statuses);
          perform public.admitpilot_check_date(v_record, 'due');
          perform public.admitpilot_check_number(v_record, 'amount', 0, 1000000000000);
          perform public.admitpilot_check_url(v_record, 'source');

        elsif v_key = 'documents' then
          perform public.admitpilot_optional_string(v_record, 'application', 100);
          perform public.admitpilot_optional_string(v_record, 'details', 20000);
          perform public.admitpilot_check_enum(v_record, 'category', c_document_categories);
          perform public.admitpilot_check_enum(v_record, 'status', c_document_statuses);
          perform public.admitpilot_check_date(v_record, 'due');
          v_file_id := coalesce(public.admitpilot_optional_string(v_record, 'fileId', 36), '');
          v_file_name := coalesce(public.admitpilot_optional_string(v_record, 'fileName', 200), '');
          v_file_size := coalesce(public.admitpilot_optional_string(v_record, 'fileSize', 20), '');
          v_has_file := v_file_id <> '' or v_file_name <> '' or v_file_size <> '';
          if v_has_file then
            if v_file_id = '' or v_file_name = '' or v_file_size = '' then
              raise exception 'document file metadata is incomplete' using errcode = '23514';
            end if;
            if v_file_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
              raise exception 'document file reference is invalid' using errcode = '23514';
            end if;
            if v_file_id = any(v_file_ids) then
              raise exception 'document file reference is duplicated' using errcode = '23514';
            end if;
            v_file_ids := array_append(v_file_ids, v_file_id);
            if strpos(v_file_name, '/') > 0 or strpos(v_file_name, chr(92)) > 0
               or v_file_name ~ '[[:cntrl:]]' or btrim(v_file_name) = ''
               or btrim(v_file_name) <> v_file_name or v_file_name in ('.', '..') then
              raise exception 'document file name is invalid' using errcode = '23514';
            end if;
            perform public.admitpilot_check_number(v_record, 'fileSize', 1, 10000000);
          end if;

        elsif v_key = 'notes' then
          perform public.admitpilot_optional_string(v_record, 'application', 100);
          perform public.admitpilot_optional_string(v_record, 'details', 20000);
        end if;

        -- University references must point at an application in this workspace.
        if v_key <> 'applications' then
          v_text := public.admitpilot_optional_string(v_record, 'application', 100);
          if v_text is not null and v_text <> '' and not (v_text = any(v_app_ids)) then
            raise exception 'record references a university that does not exist' using errcode = '23514';
          end if;
        end if;
      exception when sqlstate '23514' then
        raise exception 'workspace %[%]: %', v_key, v_idx, sqlerrm using errcode = '23514';
      end;
    end loop;
  end loop;

  -- Profile business rules.
  v_record := p_data -> 'profile';
  begin
    perform public.admitpilot_optional_string(v_record, 'name', 500);
    perform public.admitpilot_optional_string(v_record, 'degree', 500);
    perform public.admitpilot_optional_string(v_record, 'institution', 500);
    perform public.admitpilot_optional_string(v_record, 'studyCountry', 500);
    perform public.admitpilot_optional_string(v_record, 'target', 500);
    perform public.admitpilot_optional_string(v_record, 'country', 500);
    perform public.admitpilot_check_enum(v_record, 'gpaScale', array['10', '4']);
    c_moi := public.admitpilot_optional_string(v_record, 'gpaScale', 10) = '4';
    perform public.admitpilot_check_enum(v_record, 'mediumOfInstruction', array['English', 'Other']);
    perform public.admitpilot_check_enum(v_record, 'greStatus', array['Taken', 'Not taken']);
    perform public.admitpilot_check_enum(v_record, 'wesStatus', array['Completed', 'In progress', 'Not started']);
    perform public.admitpilot_check_enum(v_record, 'prerequisiteCompleted', array['Yes', 'Partial', 'No']);
    v_number := public.admitpilot_check_number(v_record, 'gpa', 0, 10);
    perform public.admitpilot_check_number(v_record, 'ielts', 0, 9);
    perform public.admitpilot_check_number(v_record, 'ieltsListening', 0, 9);
    perform public.admitpilot_check_number(v_record, 'ieltsReading', 0, 9);
    perform public.admitpilot_check_number(v_record, 'ieltsWriting', 0, 9);
    perform public.admitpilot_check_number(v_record, 'ieltsSpeaking', 0, 9);
    perform public.admitpilot_check_number(v_record, 'toefl', 0, 120);
    perform public.admitpilot_check_number(v_record, 'duolingo', 0, 160);
    perform public.admitpilot_check_number(v_record, 'budget', 0, 1000000000000);
    if c_moi and v_number is not null and v_number > 4 then
      raise exception 'profile: CGPA cannot exceed 4.0 on a 4.0 scale' using errcode = '23514';
    end if;
  exception when sqlstate '23514' then
    raise exception 'workspace profile: %', sqlerrm using errcode = '23514';
  end;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Workspace table: revision/owner enforcement trigger + RLS + grants
-- ---------------------------------------------------------------------------

create or replace function public.admitpilot_workspaces_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    if new.revision is distinct from 1 then
      raise exception 'workspace must start at revision 1' using errcode = '23514';
    end if;
    if v_uid is not null and new.owner is distinct from v_uid then
      raise exception 'workspace owner must match the signed-in user' using errcode = '42501';
    end if;
  elsif tg_op = 'UPDATE' then
    if new.owner is distinct from old.owner then
      raise exception 'workspace owner cannot be changed' using errcode = '42501';
    end if;
    -- Optimistic concurrency: every accepted update advances by exactly one.
    -- A stale client revision therefore never matches its WHERE clause, and a
    -- writer cannot repeat or skip revisions.
    if new.revision is distinct from old.revision + 1 then
      raise exception 'workspace revision must increase by exactly 1' using errcode = '23514';
    end if;
  end if;

  perform public.admitpilot_validate_workspace_data(new.data);
  return new;
end;
$$;

drop trigger if exists admitpilot_workspaces_validate on public.admitpilot_workspaces;
create trigger admitpilot_workspaces_validate
  before insert or update on public.admitpilot_workspaces
  for each row execute function public.admitpilot_workspaces_before_write();

alter table public.admitpilot_workspaces enable row level security;

-- No DELETE grant: workspace history is never destroyed through the API.
revoke all on table public.admitpilot_workspaces from anon, authenticated;
grant select on table public.admitpilot_workspaces to authenticated;
grant insert (owner, data, revision) on table public.admitpilot_workspaces to authenticated;
grant update (data, revision) on table public.admitpilot_workspaces to authenticated;

drop policy if exists admitpilot_read_own on public.admitpilot_workspaces;
drop policy if exists admitpilot_insert_own on public.admitpilot_workspaces;
drop policy if exists admitpilot_update_own on public.admitpilot_workspaces;

create policy admitpilot_read_own on public.admitpilot_workspaces
  for select to authenticated
  using (owner = (select auth.uid()));

create policy admitpilot_insert_own on public.admitpilot_workspaces
  for insert to authenticated
  with check (owner = (select auth.uid()) and revision = 1);

create policy admitpilot_update_own on public.admitpilot_workspaces
  for update to authenticated
  using (owner = (select auth.uid()))
  with check (owner = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 4. Private document bucket + storage policies + validation trigger
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'admitpilot-documents',
  'admitpilot-documents',
  false,
  10000000,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.oasis.opendocument.text',
    'application/rtf',
    'text/plain',
    'image/png',
    'image/jpeg',
    'image/webp',
    'application/octet-stream'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists admitpilot_document_upload on storage.objects;
drop policy if exists admitpilot_document_read on storage.objects;
drop policy if exists admitpilot_document_delete on storage.objects;
drop policy if exists admitpilot_document_update on storage.objects;

-- Uploads are write-once objects at `<auth uid>/<file uuid>`. Users may read
-- and delete only objects in their own folder that they own.
create policy admitpilot_document_upload on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'admitpilot-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (owner_id is null or owner_id = (select auth.uid())::text)
    and (owner is null or owner = (select auth.uid()))
  );

create policy admitpilot_document_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'admitpilot-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (owner_id = (select auth.uid())::text or owner = (select auth.uid()))
  );

create policy admitpilot_document_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'admitpilot-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (owner_id = (select auth.uid())::text or owner = (select auth.uid()))
  );

create or replace function public.admitpilot_validate_storage_object()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_uid text := auth.uid()::text;
  v_size bigint;
  v_mime text;
  v_count integer;
  v_used bigint;
  v_allowed text[] := array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.oasis.opendocument.text',
    'application/rtf',
    'text/plain',
    'image/png',
    'image/jpeg',
    'image/webp',
    'application/octet-stream'
  ];
begin
  -- Service-role/dashboard maintenance (no end-user JWT) is trusted.
  if v_uid is null then
    return new;
  end if;
  if new.bucket_id <> 'admitpilot-documents' then
    return new;
  end if;

  if new.name !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or split_part(new.name, '/', 1) <> lower(v_uid) then
    raise exception 'document path must be <your user id>/<file id>' using errcode = '42501';
  end if;

  if coalesce(new.owner_id, new.owner::text) is not null
     and coalesce(new.owner_id, new.owner::text) <> v_uid then
    raise exception 'document owner does not match the signed-in user' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.metadata is distinct from old.metadata) then
    if coalesce(new.metadata ->> 'size', '') ~ '^[0-9]+$' then
      v_size := (new.metadata ->> 'size')::bigint;
    end if;
    v_mime := nullif(new.metadata ->> 'mimetype', '');

    -- Supabase Storage inserts the row before streaming bytes and populates
    -- metadata.size on a subsequent UPDATE in the same upload transaction.
    if new.metadata is not null and new.metadata ? 'size' then
      if v_size is null or v_size <= 0 or v_size > 10000000 then
        raise exception 'file must be non-empty and no larger than 10 MB' using errcode = '23514';
      end if;
    elsif tg_op = 'UPDATE' then
      raise exception 'file metadata size is required' using errcode = '23514';
    end if;

    if v_mime is not null and not (v_mime = any(v_allowed)) then
      raise exception 'file type "%" is not allowed', v_mime using errcode = '23514';
    end if;

    -- Serialize concurrent uploads per user inside the transaction so parallel
    -- requests cannot race past the file-count or byte-quota limits.
    perform pg_advisory_xact_lock(
      hashtextextended('admitpilot_storage_quota:' || lower(v_uid), 0)
    );

    select count(*), coalesce(sum(case when (metadata ->> 'size') ~ '^[0-9]+$' then (metadata ->> 'size')::bigint else 0 end), 0)
      into v_count, v_used
      from storage.objects
      where bucket_id = 'admitpilot-documents'
        and (owner_id = v_uid or owner = auth.uid())
        and name <> new.name;

    if tg_op = 'INSERT' and v_count >= 500 then
      raise exception 'document count limit reached (500 files per account)' using errcode = '54000';
    end if;
    if v_used + coalesce(v_size, 0) > 262144000 or (tg_op = 'INSERT' and v_used >= 262144000) then
      raise exception 'storage limit reached (250 MB per account)' using errcode = '54000';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists admitpilot_storage_objects_validate on storage.objects;
create trigger admitpilot_storage_objects_validate
  before insert or update on storage.objects
  for each row execute function public.admitpilot_validate_storage_object();
