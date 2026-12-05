-- Storage-based subscriptions and manual platform-payment verification.
-- Storage quotas are enforced against actual Supabase Storage object metadata.

alter table public.freelancer_profiles
  add column if not exists plan text not null default 'free',
  add column if not exists storage_limit bigint not null default 2000000000,
  add column if not exists storage_used bigint not null default 0,
  add column if not exists subscription_status text not null default 'active',
  add column if not exists subscription_started_at timestamptz,
  add column if not exists subscription_expiry timestamptz,
  add column if not exists subscription_grace_expires_at timestamptz,
  add column if not exists payment_status text not null default 'not_required',
  add column if not exists updated_at timestamptz not null default now();

alter table public.freelancer_profiles
  drop constraint if exists freelancer_profiles_plan_check,
  add constraint freelancer_profiles_plan_check check (plan in ('free','starter','pro','business')),
  drop constraint if exists freelancer_profiles_subscription_status_check,
  add constraint freelancer_profiles_subscription_status_check check (subscription_status in ('active','expired','pending')),
  drop constraint if exists freelancer_profiles_payment_status_check,
  add constraint freelancer_profiles_payment_status_check check (payment_status in ('paid','pending','failed','not_required')),
  drop constraint if exists freelancer_profiles_storage_limit_check,
  add constraint freelancer_profiles_storage_limit_check check (storage_limit >= 0),
  drop constraint if exists freelancer_profiles_storage_used_check,
  add constraint freelancer_profiles_storage_used_check check (storage_used >= 0);

create table if not exists public.subscription_plans (
  plan_key text primary key check (plan_key in ('free','starter','pro','business')),
  name text not null,
  monthly_price_inr bigint,
  storage_limit_bytes bigint,
  description text not null default '',
  is_active boolean not null default true,
  is_custom boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (monthly_price_inr is null or monthly_price_inr >= 0),
  check (storage_limit_bytes is null or storage_limit_bytes >= 0)
);

insert into public.subscription_plans
  (plan_key,name,monthly_price_inr,storage_limit_bytes,description,is_active,is_custom,sort_order)
values
  ('free','Free',0,2000000000,'2 GB storage for getting started.',true,false,0),
  ('starter','Starter',199,50000000000,'50 GB storage for regular client work.',true,false,1),
  ('pro','Pro',599,200000000000,'200 GB storage for frequent deliveries.',true,false,2),
  ('business','Business',null,null,'Custom storage and pricing for teams.',true,true,3)
on conflict (plan_key) do nothing;

create table if not exists public.freelancer_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  plan_key text not null references public.subscription_plans(plan_key),
  status text not null check (status in ('pending','active','expired','superseded','cancelled')),
  monthly_price_inr bigint not null check (monthly_price_inr >= 0),
  storage_limit bigint not null check (storage_limit >= 0),
  started_at timestamptz,
  expires_at timestamptz,
  grace_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'pending' and started_at is null and expires_at is null) or status <> 'pending')
);
create index if not exists freelancer_subscriptions_user_created
  on public.freelancer_subscriptions(user_id,created_at desc);
create unique index if not exists freelancer_subscriptions_one_active_per_user
  on public.freelancer_subscriptions(user_id) where status = 'active';

create table if not exists public.subscription_payments (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.freelancer_subscriptions(id) on delete restrict,
  user_id uuid not null references public.users(id) on delete cascade,
  plan_key text not null references public.subscription_plans(plan_key),
  amount_inr bigint not null check (amount_inr > 0),
  storage_limit bigint not null check (storage_limit > 0),
  payer_name text not null check (char_length(payer_name) between 2 and 100),
  transaction_reference text not null unique check (char_length(transaction_reference) between 6 and 80),
  payer_note text check (char_length(payer_note) <= 500),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.users(id),
  review_note text check (char_length(review_note) <= 500)
);
create index if not exists subscription_payments_status_submitted
  on public.subscription_payments(status,submitted_at desc);
create index if not exists subscription_payments_user_submitted
  on public.subscription_payments(user_id,submitted_at desc);

create table if not exists public.subscription_payment_reviews (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.subscription_payments(id) on delete restrict,
  reviewer_id uuid not null references public.users(id),
  decision text not null check (decision in ('approved','rejected')),
  note text check (char_length(note) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists subscription_payment_reviews_payment
  on public.subscription_payment_reviews(payment_id,created_at desc);

create table if not exists public.platform_billing_settings (
  singleton boolean primary key default true check (singleton),
  upi_id text check (upi_id is null or upi_id ~ '^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$'),
  updated_by uuid references public.users(id),
  updated_at timestamptz not null default now()
);
insert into public.platform_billing_settings(singleton) values (true) on conflict (singleton) do nothing;

-- Existing users keep their private files and start on the Free tier.
update public.freelancer_profiles
set plan = coalesce(plan,'free'),
    storage_limit = coalesce(storage_limit,2000000000),
    subscription_status = coalesce(subscription_status,'active'),
    payment_status = coalesce(payment_status,'not_required');

-- Store the sum from actual private storage object metadata. Include originals,
-- generated previews, and freelancer QR images; exclude platform-owned objects.
update public.freelancer_profiles p
set storage_used = coalesce((
  select sum(coalesce(nullif(o.metadata->>'size','')::bigint,0))
  from storage.objects o
  where o.bucket_id in ('originals','previews')
    and o.name like p.user_id::text || '/%'
),0);

alter table public.subscription_plans enable row level security;
alter table public.freelancer_subscriptions enable row level security;
alter table public.subscription_payments enable row level security;
alter table public.subscription_payment_reviews enable row level security;
alter table public.platform_billing_settings enable row level security;

grant select on public.subscription_plans to anon,authenticated;
create policy "anyone reads active subscription plans"
  on public.subscription_plans for select to anon,authenticated using (is_active);

grant select on public.freelancer_subscriptions to authenticated;
create policy "freelancers read own subscription history"
  on public.freelancer_subscriptions for select to authenticated using (user_id = auth.uid());

grant select on public.subscription_payments to authenticated;
create policy "freelancers read own subscription payments"
  on public.subscription_payments for select to authenticated using (user_id = auth.uid());

-- User-editable profile fields are granted individually. Subscription and quota
-- fields can only be changed by trusted server-side functions.
drop policy if exists "freelancer manage own profile" on public.freelancer_profiles;
create policy "freelancers read own profile" on public.freelancer_profiles
  for select to authenticated using (user_id = auth.uid());
create policy "freelancers update own profile details" on public.freelancer_profiles
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke insert,update,delete on public.freelancer_profiles from authenticated;
grant update(display_name,upi_id,upi_qr_url,updated_at) on public.freelancer_profiles to authenticated;

create or replace function public.pay2unlock_storage_owner(p_name text)
returns uuid
language plpgsql immutable
set search_path = pg_catalog
as $$
begin
  if split_part(p_name,'/',1) !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return null;
  end if;
  return split_part(p_name,'/',1)::uuid;
end;
$$;
revoke all on function public.pay2unlock_storage_owner(text) from public,anon,authenticated;

create or replace function public.enforce_freelancer_storage_quota()
returns trigger
language plpgsql security definer
set search_path = public,storage,pg_temp
as $$
declare
  v_user_id uuid;
  v_plan text;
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

  -- Serialize each freelancer's uploads so parallel requests cannot overrun quota.
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 710241));
  select plan,storage_limit into v_plan,v_limit
  from public.freelancer_profiles where user_id=v_user_id for update;
  if not found then
    raise exception using errcode='P0001', message='PAY2UNLOCK_PROFILE_REQUIRED';
  end if;
  if exists (
    select 1 from public.freelancer_profiles
    where user_id=v_user_id and subscription_status <> 'active'
  ) then
    raise exception using errcode='P0001', message='PAY2UNLOCK_SUBSCRIPTION_EXPIRED';
  end if;
  if exists (
    select 1 from public.freelancer_profiles
    where user_id=v_user_id and subscription_expiry is not null and subscription_expiry <= now()
  ) then
    raise exception using errcode='P0001', message='PAY2UNLOCK_SUBSCRIPTION_EXPIRED';
  end if;
  if v_limit is null or v_limit <= 0 then
    raise exception using errcode='P0001', message='PAY2UNLOCK_PLAN_NOT_CONFIGURED';
  end if;

  select coalesce(sum(coalesce(nullif(metadata->>'size','')::bigint,0)),0)
  into v_used from storage.objects
  where bucket_id in ('originals','previews') and name like v_user_id::text || '/%';
  if tg_op = 'UPDATE' then
    v_used := greatest(0,v_used-coalesce(nullif(old.metadata->>'size','')::bigint,0));
  end if;
  if v_used + v_new_size > v_limit then
    raise exception using errcode='P0001',
      message='PAY2UNLOCK_QUOTA_EXCEEDED',
      detail='The upload would exceed the freelancer storage quota.';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_freelancer_storage_quota() from public,anon,authenticated;
drop trigger if exists pay2unlock_enforce_storage_quota on storage.objects;
create trigger pay2unlock_enforce_storage_quota
  before insert or update of metadata on storage.objects
  for each row execute function public.enforce_freelancer_storage_quota();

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
  v_name := case when tg_op = 'DELETE' then old.name else new.name end;
  v_user_id := public.pay2unlock_storage_owner(v_name);
  if v_user_id is not null then
    select coalesce(sum(coalesce(nullif(metadata->>'size','')::bigint,0)),0)
      into v_used from storage.objects
      where bucket_id in ('originals','previews') and name like v_user_id::text || '/%';
    update public.freelancer_profiles set storage_used=v_used,updated_at=now()
      where user_id=v_user_id;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.sync_freelancer_storage_usage() from public,anon,authenticated;
drop trigger if exists pay2unlock_sync_storage_usage on storage.objects;
create trigger pay2unlock_sync_storage_usage
  after insert or update of metadata or delete on storage.objects
  for each row execute function public.sync_freelancer_storage_usage();

create or replace function public.create_subscription_payment_request(
  p_user_id uuid,
  p_plan_key text,
  p_payer_name text,
  p_transaction_reference text,
  p_payer_note text default null
) returns jsonb
language plpgsql security definer
set search_path = public,pg_temp
as $$
declare
  v_plan public.subscription_plans%rowtype;
  v_subscription_id uuid;
  v_payment_id uuid;
  v_reference text := upper(trim(p_transaction_reference));
begin
  if char_length(trim(p_payer_name)) not between 2 and 100
    or char_length(v_reference) not between 6 and 80
    or char_length(coalesce(p_payer_note,'')) > 500 then
    raise exception 'invalid subscription payment details';
  end if;
  select * into v_plan from public.subscription_plans
    where plan_key=p_plan_key and is_active and not is_custom
      and monthly_price_inr > 0 and storage_limit_bytes > 0;
  if not found then raise exception 'plan is unavailable for online request'; end if;

  insert into public.freelancer_subscriptions(user_id,plan_key,status,monthly_price_inr,storage_limit)
  values (p_user_id,v_plan.plan_key,'pending',v_plan.monthly_price_inr,v_plan.storage_limit_bytes)
  returning id into v_subscription_id;
  insert into public.subscription_payments(subscription_id,user_id,plan_key,amount_inr,storage_limit,payer_name,transaction_reference,payer_note)
  values (v_subscription_id,p_user_id,v_plan.plan_key,v_plan.monthly_price_inr,v_plan.storage_limit_bytes,
    trim(p_payer_name),v_reference,nullif(trim(coalesce(p_payer_note,'')),''))
  returning id into v_payment_id;
  update public.freelancer_profiles set payment_status='pending',updated_at=now()
    where user_id=p_user_id and plan='free';
  return jsonb_build_object('payment_id',v_payment_id,'subscription_id',v_subscription_id);
end;
$$;
revoke all on function public.create_subscription_payment_request(uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.create_subscription_payment_request(uuid,text,text,text,text) to service_role;

create or replace function public.review_subscription_payment(
  p_payment_id uuid,
  p_reviewer_id uuid,
  p_decision text,
  p_note text default null
) returns void
language plpgsql security definer
set search_path = public,pg_temp
as $$
declare
  v_payment public.subscription_payments%rowtype;
  v_subscription public.freelancer_subscriptions%rowtype;
  v_start timestamptz := now();
  v_expiry timestamptz := now() + interval '1 month';
begin
  if p_decision not in ('approved','rejected') or char_length(coalesce(p_note,'')) > 500 then
    raise exception 'invalid review decision';
  end if;
  select * into v_payment from public.subscription_payments where id=p_payment_id for update;
  if not found then raise exception 'payment not found'; end if;
  if v_payment.status <> 'pending' then raise exception 'payment already reviewed'; end if;
  select * into v_subscription from public.freelancer_subscriptions where id=v_payment.subscription_id for update;
  if not found or v_subscription.status <> 'pending' then raise exception 'subscription request not pending'; end if;

  if p_decision='approved' then
    update public.freelancer_subscriptions set status='superseded',updated_at=now()
      where user_id=v_payment.user_id and status='active';
    update public.freelancer_subscriptions set status='active',started_at=v_start,expires_at=v_expiry,
      grace_expires_at=v_expiry + interval '30 days',updated_at=now()
      where id=v_subscription.id;
    update public.subscription_payments set status='approved',reviewed_at=now(),reviewed_by=p_reviewer_id,
      review_note=nullif(trim(coalesce(p_note,'')),'') where id=v_payment.id;
    update public.freelancer_profiles set plan=v_payment.plan_key,storage_limit=v_payment.storage_limit,
      subscription_status='active',subscription_started_at=v_start,subscription_expiry=v_expiry,
      subscription_grace_expires_at=v_expiry + interval '30 days',payment_status='paid',updated_at=now()
      where user_id=v_payment.user_id;
  else
    update public.freelancer_subscriptions set status='cancelled',updated_at=now() where id=v_subscription.id;
    update public.subscription_payments set status='rejected',reviewed_at=now(),reviewed_by=p_reviewer_id,
      review_note=nullif(trim(coalesce(p_note,'')),'') where id=v_payment.id;
    update public.freelancer_profiles set payment_status='failed',updated_at=now()
      where user_id=v_payment.user_id and plan='free';
  end if;

  insert into public.subscription_payment_reviews(payment_id,reviewer_id,decision,note)
    values (v_payment.id,p_reviewer_id,p_decision,nullif(trim(coalesce(p_note,'')),''));
end;
$$;
revoke all on function public.review_subscription_payment(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.review_subscription_payment(uuid,uuid,text,text) to service_role;

create or replace function public.activate_free_subscription(p_user_id uuid)
returns void language plpgsql security definer
set search_path = public,pg_temp
as $$
declare v_free_limit bigint;
begin
  select storage_limit_bytes into v_free_limit from public.subscription_plans
    where plan_key='free' and is_active and storage_limit_bytes is not null;
  if not found then raise exception 'free plan is unavailable'; end if;
  update public.freelancer_subscriptions set status='cancelled',updated_at=now()
    where user_id=p_user_id and status='active';
  update public.freelancer_profiles set plan='free',storage_limit=v_free_limit,subscription_status='active',
    subscription_started_at=null,subscription_expiry=null,subscription_grace_expires_at=null,
    payment_status='not_required',updated_at=now()
    where user_id=p_user_id;
end;
$$;
revoke all on function public.activate_free_subscription(uuid) from public,anon,authenticated;
grant execute on function public.activate_free_subscription(uuid) to service_role;

create or replace function public.expire_subscription_if_due(p_user_id uuid)
returns boolean language plpgsql security definer
set search_path = public,pg_temp
as $$
declare v_free_limit bigint;
begin
  select storage_limit_bytes into v_free_limit from public.subscription_plans
    where plan_key='free' and is_active and storage_limit_bytes is not null;
  if not found then raise exception 'free plan is unavailable'; end if;
  if exists(select 1 from public.freelancer_profiles where user_id=p_user_id
      and plan <> 'free' and subscription_status='active'
      and subscription_expiry is not null and subscription_expiry <= now()) then
    update public.freelancer_subscriptions set status='expired',updated_at=now()
      where user_id=p_user_id and status='active' and expires_at <= now();
    update public.freelancer_profiles set plan='free',storage_limit=v_free_limit,
      subscription_status='expired',subscription_grace_expires_at=subscription_expiry + interval '30 days',
      updated_at=now() where user_id=p_user_id;
    return true;
  end if;
  return false;
end;
$$;
revoke all on function public.expire_subscription_if_due(uuid) from public,anon,authenticated;
grant execute on function public.expire_subscription_if_due(uuid) to service_role;

grant usage on schema storage to service_role;
grant select on storage.objects to service_role;
grant insert,update,delete on public.subscription_plans to service_role;
grant select,insert,update on public.freelancer_subscriptions to service_role;
grant select,insert,update on public.subscription_payments to service_role;
grant select,insert on public.subscription_payment_reviews to service_role;
grant select,insert,update on public.platform_billing_settings to service_role;
grant select,update on public.freelancer_profiles to service_role;
