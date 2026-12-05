-- Supabase Storage performs an authorization insert before streaming the object.
-- In this preflight row the declared byte count is metadata.contentLength; the
-- final stored row also has metadata.size. Accept either value while keeping
-- quota enforcement enabled and fail closed when neither is available.

create or replace function public.pay2unlock_storage_object_size(p_metadata jsonb)
returns bigint
language sql
immutable
set search_path = pg_catalog
as $$
  select coalesce(
    nullif(p_metadata->>'size','')::bigint,
    nullif(p_metadata->>'contentLength','')::bigint
  );
$$;
revoke all on function public.pay2unlock_storage_object_size(jsonb) from public, anon, authenticated;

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
      coalesce((select sum(coalesce(public.pay2unlock_storage_object_size(o.metadata),0)) from storage.objects o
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

  v_new_size := public.pay2unlock_storage_object_size(new.metadata);
  if v_new_size is null or v_new_size < 0 then
    raise exception using
      errcode='P0001',
      message='PAY2UNLOCK_STORAGE_SIZE_UNAVAILABLE',
      detail='Supabase Storage did not provide size or contentLength metadata.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 710241));
  select storage_limit into v_limit from public.freelancer_profiles where user_id=v_user_id for update;
  if not found then raise exception using errcode='P0001', message='PAY2UNLOCK_PROFILE_REQUIRED'; end if;
  if exists(select 1 from public.freelancer_profiles where user_id=v_user_id and
    (subscription_status <> 'active' or (subscription_expiry is not null and subscription_expiry <= now()))) then
    raise exception using errcode='P0001', message='PAY2UNLOCK_SUBSCRIPTION_EXPIRED';
  end if;
  select
    coalesce((select sum(coalesce(public.pay2unlock_storage_object_size(metadata),0)) from storage.objects
      where bucket_id in ('originals','previews') and name like v_user_id::text || '/%'),0)
    + coalesce((select sum(size_bytes) from public.r2_storage_objects where owner_id=v_user_id),0)
    + coalesce((select sum(expected_bytes) from public.r2_storage_upload_reservations where owner_id=v_user_id and expires_at>now()),0)
    into v_used;
  if tg_op = 'UPDATE' then
    v_used := greatest(0,v_used-coalesce(public.pay2unlock_storage_object_size(old.metadata),0));
  end if;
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
    coalesce((select sum(coalesce(public.pay2unlock_storage_object_size(metadata),0)) from storage.objects
      where bucket_id in ('originals','previews') and name like p_user_id::text || '/%'),0)
    + coalesce((select sum(size_bytes) from public.r2_storage_objects where owner_id=p_user_id),0)
    + coalesce((select sum(expected_bytes) from public.r2_storage_upload_reservations where owner_id=p_user_id and expires_at>now()),0)
    into v_used;
  if v_limit is null or v_used + p_expected_bytes > v_limit then raise exception 'PAY2UNLOCK_QUOTA_EXCEEDED'; end if;
  insert into public.r2_storage_upload_reservations(storage_path,staging_key,owner_id,purpose,expected_bytes)
    values(p_storage_path,p_staging_key,p_user_id,p_purpose,p_expected_bytes);
end;
$$;

-- Recompute the cached usage counter from private object metadata without
-- changing any object, policy, subscription, or customer file.
update public.freelancer_profiles p
set storage_used = coalesce((
  select sum(coalesce(public.pay2unlock_storage_object_size(o.metadata),0))
  from storage.objects o
  where o.bucket_id in ('originals','previews') and o.name like p.user_id::text || '/%'
),0) + coalesce((
  select sum(r.size_bytes) from public.r2_storage_objects r where r.owner_id=p.user_id
),0), updated_at=now();
