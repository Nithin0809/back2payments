-- Cloudflare R2 object inventory, short-lived upload reservations, and mixed-provider quotas.
-- Untagged storage_path values remain in Supabase Storage; new R2 paths use the r2: prefix.

create table if not exists public.r2_storage_objects (
  storage_path text primary key,
  owner_id uuid not null references public.users(id) on delete cascade,
  purpose text not null check (purpose in ('original','preview','qr')),
  size_bytes bigint not null check (size_bytes > 0),
  created_at timestamptz not null default now(),
  check (storage_path like 'r2:' || owner_id::text || '/%')
);
create index if not exists r2_storage_objects_owner on public.r2_storage_objects(owner_id);

create table if not exists public.r2_storage_upload_reservations (
  storage_path text primary key,
  staging_key text not null unique,
  owner_id uuid not null references public.users(id) on delete cascade,
  purpose text not null check (purpose in ('original','preview','qr')),
  expected_bytes bigint not null check (expected_bytes > 0),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 hours',
  check (storage_path like 'r2:' || owner_id::text || '/%'),
  check (staging_key like 'staging/' || owner_id::text || '/%')
);
create index if not exists r2_storage_upload_reservations_owner on public.r2_storage_upload_reservations(owner_id,expires_at);

alter table public.r2_storage_objects enable row level security;
alter table public.r2_storage_upload_reservations enable row level security;
revoke all on public.r2_storage_objects, public.r2_storage_upload_reservations from public, anon, authenticated;
grant all on public.r2_storage_objects, public.r2_storage_upload_reservations to service_role;

create or replace function public.sync_freelancer_storage_usage()
returns trigger
language plpgsql security definer
set search_path = public,storage,pg_temp
as $$
declare
  v_name text;
  v_user_id uuid;
  v_used bigint;
begin
  if tg_table_name = 'r2_storage_objects' then
    v_user_id := case when tg_op = 'DELETE' then old.owner_id else new.owner_id end;
  else
    v_name := case when tg_op = 'DELETE' then old.name else new.name end;
    v_user_id := public.pay2unlock_storage_owner(v_name);
  end if;
  if v_user_id is not null then
    select
      coalesce((select sum(coalesce(nullif(o.metadata->>'size','')::bigint,0)) from storage.objects o
        where o.bucket_id in ('originals','previews') and o.name like v_user_id::text || '/%'),0)
      + coalesce((select sum(size_bytes) from public.r2_storage_objects where owner_id=v_user_id),0)
      into v_used;
    update public.freelancer_profiles set storage_used=v_used,updated_at=now() where user_id=v_user_id;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.sync_freelancer_storage_usage() from public,anon,authenticated;
drop trigger if exists pay2unlock_sync_r2_storage_usage on public.r2_storage_objects;
create trigger pay2unlock_sync_r2_storage_usage
  after insert or update of size_bytes or delete on public.r2_storage_objects
  for each row execute function public.sync_freelancer_storage_usage();

create or replace function public.enforce_freelancer_storage_quota()
returns trigger
language plpgsql security definer
set search_path = public,storage,pg_temp
as $$
declare
  v_user_id uuid;
  v_limit bigint;
  v_used bigint;
  v_new_size bigint;
begin
  if new.bucket_id not in ('originals','previews') then return new; end if;
  v_user_id := public.pay2unlock_storage_owner(new.name);
  if v_user_id is null then return new; end if;
  v_new_size := nullif(new.metadata->>'size','')::bigint;
  if v_new_size is null or v_new_size < 0 then
    raise exception using errcode='P0001', message='PAY2UNLOCK_STORAGE_SIZE_UNAVAILABLE';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 710241));
  select storage_limit into v_limit from public.freelancer_profiles where user_id=v_user_id for update;
  if not found then raise exception using errcode='P0001', message='PAY2UNLOCK_PROFILE_REQUIRED'; end if;
  if exists(select 1 from public.freelancer_profiles where user_id=v_user_id and
    (subscription_status <> 'active' or (subscription_expiry is not null and subscription_expiry <= now()))) then
    raise exception using errcode='P0001', message='PAY2UNLOCK_SUBSCRIPTION_EXPIRED';
  end if;
  select
    coalesce((select sum(coalesce(nullif(metadata->>'size','')::bigint,0)) from storage.objects
      where bucket_id in ('originals','previews') and name like v_user_id::text || '/%'),0)
    + coalesce((select sum(size_bytes) from public.r2_storage_objects where owner_id=v_user_id),0)
    + coalesce((select sum(expected_bytes) from public.r2_storage_upload_reservations where owner_id=v_user_id and expires_at>now()),0)
    into v_used;
  if tg_op = 'UPDATE' then v_used := greatest(0,v_used-coalesce(nullif(old.metadata->>'size','')::bigint,0)); end if;
  if v_limit is null or v_limit <= 0 then raise exception using errcode='P0001', message='PAY2UNLOCK_PLAN_NOT_CONFIGURED'; end if;
  if v_used + v_new_size > v_limit then
    raise exception using errcode='P0001', message='PAY2UNLOCK_QUOTA_EXCEEDED', detail='The upload would exceed the freelancer storage quota.';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_freelancer_storage_quota() from public,anon,authenticated;

create or replace function public.reserve_r2_storage_upload(
  p_user_id uuid,p_storage_path text,p_staging_key text,p_expected_bytes bigint,p_purpose text
) returns void
language plpgsql security definer
set search_path = public,storage,pg_temp
as $$
declare v_limit bigint; v_used bigint;
begin
  if p_storage_path not like 'r2:' || p_user_id::text || '/%' or
     p_staging_key not like 'staging/' || p_user_id::text || '/%' or
     p_expected_bytes <= 0 or p_purpose not in ('original','preview','qr') then
    raise exception 'invalid upload reservation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,710241));
  select storage_limit into v_limit from public.freelancer_profiles where user_id=p_user_id for update;
  if not found then raise exception 'PAY2UNLOCK_PROFILE_REQUIRED'; end if;
  if exists(select 1 from public.freelancer_profiles where user_id=p_user_id and
    (subscription_status <> 'active' or (subscription_expiry is not null and subscription_expiry <= now()))) then
    raise exception 'PAY2UNLOCK_SUBSCRIPTION_EXPIRED';
  end if;
  delete from public.r2_storage_upload_reservations where expires_at <= now();
  select
    coalesce((select sum(coalesce(nullif(metadata->>'size','')::bigint,0)) from storage.objects
      where bucket_id in ('originals','previews') and name like p_user_id::text || '/%'),0)
    + coalesce((select sum(size_bytes) from public.r2_storage_objects where owner_id=p_user_id),0)
    + coalesce((select sum(expected_bytes) from public.r2_storage_upload_reservations where owner_id=p_user_id and expires_at>now()),0)
    into v_used;
  if v_limit is null or v_used + p_expected_bytes > v_limit then raise exception 'PAY2UNLOCK_QUOTA_EXCEEDED'; end if;
  insert into public.r2_storage_upload_reservations(storage_path,staging_key,owner_id,purpose,expected_bytes)
    values(p_storage_path,p_staging_key,p_user_id,p_purpose,p_expected_bytes);
end;
$$;

create or replace function public.complete_r2_storage_upload(p_storage_path text,p_actual_bytes bigint)
returns void
language plpgsql security definer
set search_path = public,pg_temp
as $$
declare v_res public.r2_storage_upload_reservations%rowtype;
begin
  select * into v_res from public.r2_storage_upload_reservations where storage_path=p_storage_path for update;
  if not found or v_res.expires_at <= now() then raise exception 'upload reservation expired'; end if;
  if p_actual_bytes <> v_res.expected_bytes then raise exception 'uploaded size mismatch'; end if;
  insert into public.r2_storage_objects(storage_path,owner_id,purpose,size_bytes)
    values(v_res.storage_path,v_res.owner_id,v_res.purpose,p_actual_bytes);
  delete from public.r2_storage_upload_reservations where storage_path=p_storage_path;
end;
$$;

create or replace function public.release_r2_storage_upload(p_storage_path text)
returns void language sql security definer set search_path=public,pg_temp
as $$ delete from public.r2_storage_upload_reservations where storage_path=p_storage_path $$;

create or replace function public.remove_r2_storage_object(p_storage_path text)
returns void language sql security definer set search_path=public,pg_temp
as $$ delete from public.r2_storage_objects where storage_path=p_storage_path $$;

revoke all on function public.reserve_r2_storage_upload(uuid,text,text,bigint,text) from public,anon,authenticated;
revoke all on function public.complete_r2_storage_upload(text,bigint) from public,anon,authenticated;
revoke all on function public.release_r2_storage_upload(text) from public,anon,authenticated;
revoke all on function public.remove_r2_storage_object(text) from public,anon,authenticated;
grant execute on function public.reserve_r2_storage_upload(uuid,text,text,bigint,text) to service_role;
grant execute on function public.complete_r2_storage_upload(text,bigint) to service_role;
grant execute on function public.release_r2_storage_upload(text) to service_role;
grant execute on function public.remove_r2_storage_object(text) to service_role;

-- Backfill usage from both providers based on server-side object inventories.
update public.freelancer_profiles p set storage_used =
  coalesce((select sum(coalesce(nullif(o.metadata->>'size','')::bigint,0)) from storage.objects o
    where o.bucket_id in ('originals','previews') and o.name like p.user_id::text || '/%'),0)
  + coalesce((select sum(size_bytes) from public.r2_storage_objects r where r.owner_id=p.user_id),0);
