-- Knowledge Health Check: database setup.
-- Run once in the Supabase dashboard: SQL Editor -> New query -> paste this file -> Run.
-- Safe to run again.

-- 1. Documents, checks and settings for users who keep documents "on the server".
create table if not exists public.kv_docs (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  path       text        not null,
  parent     text        not null,
  data       jsonb       not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, path)
);
create index if not exists kv_docs_parent_idx on public.kv_docs (user_id, parent);
alter table public.kv_docs enable row level security;
-- Newer Supabase projects don't expose new tables to signed-in users automatically.
grant select, insert, update, delete on public.kv_docs to authenticated;
revoke all on public.kv_docs from anon;

drop policy if exists "kv_docs: read own"   on public.kv_docs;
drop policy if exists "kv_docs: insert own" on public.kv_docs;
drop policy if exists "kv_docs: update own" on public.kv_docs;
drop policy if exists "kv_docs: delete own" on public.kv_docs;
create policy "kv_docs: read own"   on public.kv_docs for select to authenticated using (auth.uid() = user_id);
create policy "kv_docs: insert own" on public.kv_docs for insert to authenticated with check (auth.uid() = user_id);
create policy "kv_docs: update own" on public.kv_docs for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "kv_docs: delete own" on public.kv_docs for delete to authenticated using (auth.uid() = user_id);

-- 2. Daily AI allowance per user.
create table if not exists public.ai_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day     date not null default current_date,
  calls   int  not null default 0,
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security;
grant select on public.ai_usage to authenticated;
revoke all on public.ai_usage from anon;
drop policy if exists "ai_usage: read own" on public.ai_usage;
create policy "ai_usage: read own" on public.ai_usage for select to authenticated using (auth.uid() = user_id);

-- Counts one AI request for the signed-in user and says whether it is within the allowance.
create or replace function public.use_ai_quota(max_calls int)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare used int;
begin
  if auth.uid() is null then return false; end if;
  insert into public.ai_usage (user_id, day, calls) values (auth.uid(), current_date, 1)
  on conflict (user_id, day) do update set calls = public.ai_usage.calls + 1
  returning calls into used;
  return used <= max_calls;
end;
$$;
revoke all on function public.use_ai_quota(int) from public, anon;
grant execute on function public.use_ai_quota(int) to authenticated;

-- 3. Private storage for original files (server mode). Each user can only reach files under their own folder.
insert into storage.buckets (id, name, public, file_size_limit)
values ('originals', 'originals', false, 20971520)
on conflict (id) do nothing;

drop policy if exists "originals: read own"   on storage.objects;
drop policy if exists "originals: insert own" on storage.objects;
drop policy if exists "originals: delete own" on storage.objects;
create policy "originals: read own"   on storage.objects for select to authenticated using (bucket_id = 'originals' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "originals: insert own" on storage.objects for insert to authenticated with check (bucket_id = 'originals' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "originals: delete own" on storage.objects for delete to authenticated using (bucket_id = 'originals' and (storage.foldername(name))[1] = auth.uid()::text);
