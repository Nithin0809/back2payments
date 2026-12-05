-- Idempotent reconciliation migration for existing databases.
-- Preserves all existing data while fixing razorpay_webhook_events columns
-- and restoring pay2unlock_storage_object_size() in quota functions.

alter table public.razorpay_webhook_events
  add column if not exists event_created_at timestamptz,
  add column if not exists received_at timestamptz not null default now(),
  add column if not exists created_at timestamptz not null default now();

create index if not exists razorpay_webhook_events_processed
  on public.razorpay_webhook_events(processed_at, created_at desc);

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

create or replace function public.reserve_r2_storage_upload(
  p_user_id uuid, p_storage_path text, p_staging_key text, p_expected_bytes bigint, p_purpose text
) returns void
language plpgsql security definer
set search_path = public, storage, pg_temp
as $$
declare
  v_limit bigint;
  v_used bigint;
  v_max_file bigint;
begin
  if p_storage_path not like 'r2:' || p_user_id::text || '/%'
     or p_staging_key not like 'staging/' || p_user_id::text || '/%'
     or p_expected_bytes <= 0
     or p_purpose not in ('original','preview','qr') then
    raise exception 'invalid upload reservation';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 710241));
  select f.storage_limit, pl.max_file_size_bytes into v_limit, v_max_file
    from public.freelancer_profiles f
    join public.subscription_plans pl on pl.plan_key = f.plan
    where f.user_id = p_user_id and pl.is_active
    for update of f;
  if not found then
    raise exception 'PAY2UNLOCK_PROFILE_OR_PLAN_REQUIRED';
  end if;

  if exists(
    select 1 from public.freelancer_profiles
    where user_id = p_user_id
      and (subscription_status <> 'active' or (subscription_expiry is not null and subscription_expiry <= now()))
  ) then
    raise exception 'PAY2UNLOCK_SUBSCRIPTION_EXPIRED';
  end if;

  if p_purpose = 'original' and (v_max_file is null or p_expected_bytes > v_max_file) then
    raise exception 'PAY2UNLOCK_FILE_SIZE_LIMIT';
  end if;

  delete from public.r2_storage_upload_reservations where expires_at <= now();

  select
    coalesce((select sum(coalesce(public.pay2unlock_storage_object_size(metadata), 0))
      from storage.objects
      where bucket_id in ('originals','previews') and name like p_user_id::text || '/%'), 0)
    + coalesce((select sum(size_bytes) from public.r2_storage_objects where owner_id = p_user_id), 0)
    + coalesce((select sum(expected_bytes) from public.r2_storage_upload_reservations where owner_id = p_user_id and expires_at > now()), 0)
    into v_used;

  if v_limit is null or v_used + p_expected_bytes > v_limit then
    raise exception 'PAY2UNLOCK_QUOTA_EXCEEDED';
  end if;

  insert into public.r2_storage_upload_reservations(storage_path, staging_key, owner_id, purpose, expected_bytes)
    values (p_storage_path, p_staging_key, p_user_id, p_purpose, p_expected_bytes);
end;
$$;
revoke all on function public.reserve_r2_storage_upload(uuid, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.reserve_r2_storage_upload(uuid, text, text, bigint, text) to service_role;

create or replace function public.enforce_freelancer_storage_quota()
returns trigger
language plpgsql security definer
set search_path = public, storage, pg_temp
as $$
declare
  v_user_id uuid;
  v_limit bigint;
  v_used bigint;
  v_new_size bigint;
  v_plan text;
  v_max_file bigint;
begin
  if new.bucket_id not in ('originals','previews') then return new; end if;
  v_user_id := public.pay2unlock_storage_owner(new.name);
  if v_user_id is null then return new; end if;

  v_new_size := public.pay2unlock_storage_object_size(new.metadata);
  if v_new_size is null or v_new_size < 0 then
    raise exception using
      errcode = 'P0001',
      message = 'PAY2UNLOCK_STORAGE_SIZE_UNAVAILABLE',
      detail = 'Supabase Storage did not provide size or contentLength metadata.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 710241));
  select f.plan, f.storage_limit, p.max_file_size_bytes into v_plan, v_limit, v_max_file
    from public.freelancer_profiles f
    join public.subscription_plans p on p.plan_key = f.plan
    where f.user_id = v_user_id and p.is_active
    for update of f;
  if not found then
    raise exception using errcode = 'P0001', message = 'PAY2UNLOCK_PROFILE_OR_PLAN_REQUIRED';
  end if;

  if exists(
    select 1 from public.freelancer_profiles
    where user_id = v_user_id
      and (subscription_status <> 'active' or (subscription_expiry is not null and subscription_expiry <= now()))
  ) then
    raise exception using errcode = 'P0001', message = 'PAY2UNLOCK_SUBSCRIPTION_EXPIRED';
  end if;

  if new.bucket_id = 'originals' and (v_max_file is null or v_new_size > v_max_file) then
    raise exception using errcode = 'P0001', message = 'PAY2UNLOCK_FILE_SIZE_LIMIT';
  end if;

  select
    coalesce((select sum(coalesce(public.pay2unlock_storage_object_size(metadata), 0))
      from storage.objects
      where bucket_id in ('originals','previews') and name like v_user_id::text || '/%'), 0)
    + coalesce((select sum(size_bytes) from public.r2_storage_objects where owner_id = v_user_id), 0)
    + coalesce((select sum(expected_bytes) from public.r2_storage_upload_reservations where owner_id = v_user_id and expires_at > now()), 0)
    into v_used;

  if tg_op = 'UPDATE' then
    v_used := greatest(0, v_used - coalesce(public.pay2unlock_storage_object_size(old.metadata), 0));
  end if;

  if v_limit is null or v_used + v_new_size > v_limit then
    raise exception using errcode = 'P0001', message = 'PAY2UNLOCK_QUOTA_EXCEEDED', detail = 'The upload would exceed the freelancer storage quota.';
  end if;

  return new;
end;
$$;
revoke all on function public.enforce_freelancer_storage_quota() from public, anon, authenticated;

create or replace function public.expire_subscription_if_due(p_user_id uuid)
returns boolean
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_free_limit bigint;
  v_expired boolean := false;
begin
  select storage_limit_bytes into v_free_limit
    from public.subscription_plans
    where plan_key = 'free' and is_active and storage_limit_bytes is not null;
  if not found then raise exception 'free plan is unavailable'; end if;

  if exists(
    select 1 from public.freelancer_profiles
    where user_id = p_user_id and plan <> 'free'
      and ((subscription_status = 'active' and subscription_expiry is not null and subscription_expiry <= now())
        or (subscription_status = 'pending' and subscription_grace_expires_at is not null and subscription_grace_expires_at <= now()))
  ) then
    update public.freelancer_subscriptions
      set status = 'expired', updated_at = now()
      where user_id = p_user_id and status in ('active','past_due')
        and (expires_at <= now() or grace_expires_at <= now());
    update public.freelancer_profiles
      set plan = 'free',
          storage_limit = v_free_limit,
          subscription_status = 'expired',
          subscription_grace_expires_at = coalesce(subscription_grace_expires_at, subscription_expiry + interval '7 days'),
          subscription_cancel_at_period_end = false,
          payment_status = 'failed',
          updated_at = now()
      where user_id = p_user_id;
    v_expired := true;
  end if;
  return v_expired;
end;
$$;
revoke all on function public.expire_subscription_if_due(uuid) from public, anon, authenticated;
grant execute on function public.expire_subscription_if_due(uuid) to service_role;
