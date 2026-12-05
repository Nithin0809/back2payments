-- Persist plan rules centrally and enforce limits at trusted server/database boundaries.
alter table public.subscription_plans
  add column if not exists max_file_size_bytes bigint,
  add column if not exists monthly_delivery_limit integer,
  add column if not exists active_delivery_limit integer,
  add column if not exists max_link_expiry_days integer,
  add column if not exists preview_tier text not null default 'basic',
  add column if not exists payment_reminders boolean not null default false,
  add column if not exists download_tracking boolean not null default false,
  add column if not exists analytics_tier text not null default 'basic',
  add column if not exists remove_branding boolean not null default false,
  add column if not exists custom_branding boolean not null default false,
  add column if not exists download_controls boolean not null default false,
  add column if not exists client_activity boolean not null default false,
  add column if not exists priority_support boolean not null default false,
  add column if not exists team_accounts boolean not null default false,
  add column if not exists team_seat_limit integer,
  add column if not exists api_access boolean not null default false,
  add column if not exists razorpay_plan_id text,
  add column if not exists entitlement_config jsonb not null default '{}'::jsonb;

alter table public.subscription_plans
  drop constraint if exists subscription_plans_max_file_size_check,
  add constraint subscription_plans_max_file_size_check check (max_file_size_bytes is null or max_file_size_bytes > 0),
  drop constraint if exists subscription_plans_monthly_delivery_check,
  add constraint subscription_plans_monthly_delivery_check check (monthly_delivery_limit is null or monthly_delivery_limit >= 0),
  drop constraint if exists subscription_plans_active_delivery_check,
  add constraint subscription_plans_active_delivery_check check (active_delivery_limit is null or active_delivery_limit >= 0),
  drop constraint if exists subscription_plans_expiry_check,
  add constraint subscription_plans_expiry_check check (max_link_expiry_days is null or max_link_expiry_days > 0),
  drop constraint if exists subscription_plans_preview_tier_check,
  add constraint subscription_plans_preview_tier_check check (preview_tier in ('basic','advanced')),
  drop constraint if exists subscription_plans_analytics_tier_check,
  add constraint subscription_plans_analytics_tier_check check (analytics_tier in ('basic','detailed','advanced'));

update public.subscription_plans set
  max_file_size_bytes=case plan_key when 'free' then 500000000 when 'starter' then 2000000000 when 'pro' then 5000000000 else null end,
  monthly_delivery_limit=case plan_key when 'free' then 5 when 'starter' then 50 when 'pro' then 200 else null end,
  active_delivery_limit=case plan_key when 'free' then 3 when 'starter' then 25 else null end,
  max_link_expiry_days=case plan_key when 'free' then 7 when 'starter' then 30 else null end,
  preview_tier=case when plan_key in ('pro','business') then 'advanced' else 'basic' end,
  payment_reminders=plan_key in ('starter','pro','business'),
  download_tracking=plan_key in ('starter','pro','business'),
  analytics_tier=case plan_key when 'pro' then 'detailed' when 'business' then 'advanced' else 'basic' end,
  remove_branding=plan_key in ('starter','pro','business'),
  custom_branding=plan_key in ('pro','business'),
  download_controls=plan_key in ('pro','business'),
  client_activity=plan_key in ('pro','business'),
  priority_support=plan_key in ('pro','business'),
  team_accounts=plan_key='business',
  team_seat_limit=case when plan_key='business' then null else 0 end,
  api_access=plan_key='business',
  entitlement_config=coalesce(entitlement_config,'{}'::jsonb)
where plan_key in ('free','starter','pro','business');

alter table public.freelancer_profiles
  add column if not exists billing_period_start timestamptz,
  add column if not exists billing_period_end timestamptz,
  add column if not exists subscription_cancel_at_period_end boolean not null default false,
  add column if not exists brand_name text,
  add column if not exists brand_logo_path text,
  add column if not exists brand_color text;
alter table public.freelancer_profiles drop constraint if exists freelancer_profiles_brand_color_check;
alter table public.freelancer_profiles add constraint freelancer_profiles_brand_color_check
  check (brand_color is null or brand_color ~ '^#[0-9A-Fa-f]{6}$');
grant update(brand_name,brand_logo_path,brand_color) on public.freelancer_profiles to authenticated;

alter table public.freelancer_subscriptions
  add column if not exists provider text not null default 'manual',
  add column if not exists provider_subscription_id text,
  add column if not exists cancel_at_period_end boolean not null default false,
  add column if not exists billing_period_start timestamptz,
  add column if not exists billing_period_end timestamptz,
  add column if not exists last_payment_id text,
  add column if not exists failure_count integer not null default 0,
  add column if not exists pending_plan_key text references public.subscription_plans(plan_key),
  add column if not exists pending_monthly_price_inr bigint,
  add column if not exists pending_storage_limit bigint,
  add column if not exists pending_razorpay_plan_id text,
  add column if not exists scheduled_change_at timestamptz;
alter table public.freelancer_subscriptions drop constraint if exists freelancer_subscriptions_status_check;
alter table public.freelancer_subscriptions add constraint freelancer_subscriptions_status_check
  check (status in ('pending','active','past_due','expired','superseded','cancelled'));
create unique index if not exists freelancer_subscriptions_provider_id_unique
  on public.freelancer_subscriptions(provider,provider_subscription_id)
  where provider_subscription_id is not null;

create table if not exists public.razorpay_webhook_events (
  event_id text primary key,
  event_type text not null,
  payload jsonb not null,
  processed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.razorpay_webhook_events enable row level security;
revoke all on public.razorpay_webhook_events from public,anon,authenticated;
grant select,insert,update on public.razorpay_webhook_events to service_role;

create table if not exists public.subscription_payment_events (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.freelancer_subscriptions(id) on delete restrict,
  user_id uuid not null references public.users(id) on delete cascade,
  provider_payment_id text not null unique,
  amount_inr bigint not null check (amount_inr >= 0),
  currency text not null default 'INR',
  status text not null check (status in ('captured','failed','refunded')),
  created_at timestamptz not null default now()
);
alter table public.subscription_payment_events enable row level security;
drop policy if exists "freelancers read own subscription charges" on public.subscription_payment_events;
create policy "freelancers read own subscription charges" on public.subscription_payment_events
  for select to authenticated using (user_id=auth.uid());
revoke insert,update,delete on public.subscription_payment_events from anon,authenticated;
grant select on public.subscription_payment_events to authenticated;
grant select,insert,update on public.subscription_payment_events to service_role;

alter table public.projects
  add column if not exists client_email text,
  add column if not exists download_limit integer,
  add column if not exists access_code_hash text,
  add column if not exists reminder_enabled boolean not null default false;
alter table public.previews add column if not exists mime_type text not null default 'image/jpeg';
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('previews','previews',false,52428800,array['image/jpeg','image/png','image/webp','video/webm','video/mp4'])
on conflict(id) do update set public=false,file_size_limit=52428800,allowed_mime_types=excluded.allowed_mime_types;
alter table public.files drop constraint if exists files_size_bytes_check;
alter table public.files add constraint files_size_bytes_check check (size_bytes between 1 and 5000000000);
alter table public.r2_storage_upload_reservations add column if not exists multipart_upload_id text;
alter table public.delivery_links
  add column if not exists download_limit integer,
  add column if not exists access_code_hash text;
alter table public.downloads
  add column if not exists status text not null default 'authorized',
  add column if not exists grant_hash text unique,
  add column if not exists expires_at timestamptz,
  add column if not exists started_at timestamptz,
  add column if not exists completed_at timestamptz,
  add column if not exists bytes_sent bigint not null default 0,
  add column if not exists failure_reason text;
alter table public.downloads drop constraint if exists downloads_status_check;
alter table public.downloads add constraint downloads_status_check check (status in ('authorized','started','completed','interrupted','partial','failed'));
create index if not exists downloads_project_completed on public.downloads(project_id,completed_at desc) where status='completed';

create table if not exists public.payment_reminders (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references public.users(id) on delete cascade,
  client_email text not null,
  scheduled_for timestamptz not null,
  sent_at timestamptz,
  status text not null default 'queued' check (status in ('queued','sent','failed','cancelled')),
  failure_reason text,
  created_at timestamptz not null default now(),
  unique(project_id,scheduled_for)
);
create index if not exists payment_reminders_due on public.payment_reminders(scheduled_for) where status='queued';
alter table public.payment_reminders enable row level security;
drop policy if exists "owners read own reminders" on public.payment_reminders;
create policy "owners read own reminders" on public.payment_reminders for select to authenticated using (owner_id=auth.uid());
revoke insert,update,delete on public.payment_reminders from anon,authenticated;
grant select on public.payment_reminders to authenticated;

-- Sensitive records are written only after the authenticated routes validate plan and ownership.
drop policy if exists "owners manage projects" on public.projects;
drop policy if exists "owners read projects" on public.projects;
create policy "owners read projects" on public.projects for select to authenticated using(owner_id=auth.uid());
revoke insert,update,delete on public.projects from authenticated;
grant select on public.projects to authenticated;

drop policy if exists "owners manage files" on public.files;
drop policy if exists "owners read files" on public.files;
create policy "owners read files" on public.files for select to authenticated using(owner_id=auth.uid());
revoke insert,update,delete on public.files from authenticated;
grant select on public.files to authenticated;
grant select,insert on public.files to service_role;

drop policy if exists "owners manage previews" on public.previews;
drop policy if exists "owners read previews" on public.previews;
create policy "owners read previews" on public.previews for select to authenticated using(exists(select 1 from public.files f where f.id=file_id and f.owner_id=auth.uid()));
revoke insert,update,delete on public.previews from authenticated;
grant select on public.previews to authenticated;
grant select,insert on public.previews to service_role;

drop policy if exists "owners create delivery links" on public.delivery_links;
revoke insert,update,delete on public.delivery_links from authenticated;
grant select on public.delivery_links to authenticated;

drop policy if exists "owners manage payment requests" on public.payment_requests;
drop policy if exists "owners read payment requests" on public.payment_requests;
create policy "owners read payment requests" on public.payment_requests for select to authenticated using(exists(select 1 from public.projects p where p.id=project_id and p.owner_id=auth.uid()));
revoke insert,update,delete on public.payment_requests from authenticated;
grant select on public.payment_requests to authenticated;

grant select,insert on public.projects to service_role;
grant select,insert,update on public.freelancer_profiles to service_role;
grant select,insert,update,delete on public.delivery_links to service_role;
grant select on public.downloads to authenticated;
grant select,insert,update on public.downloads to service_role;

create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 80),
  token_hash text not null unique check (char_length(token_hash)=64),
  token_prefix text not null check (char_length(token_prefix) between 8 and 20),
  scopes text[] not null default array['deliveries:read']::text[],
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists api_keys_user_active on public.api_keys(user_id,created_at desc) where revoked_at is null;
alter table public.api_keys enable row level security;
drop policy if exists "business users read own api keys" on public.api_keys;
create policy "business users read own api keys" on public.api_keys for select to authenticated using(user_id=auth.uid());
revoke insert,update,delete on public.api_keys from anon,authenticated;
grant select on public.api_keys to authenticated;
grant select,insert,update on public.api_keys to service_role;

-- Apply expiry/grace transitions without deleting or changing stored objects.
create or replace function public.expire_subscription_if_due(p_user_id uuid)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare v_free_limit bigint; v_expired boolean:=false;
begin
  select storage_limit_bytes into v_free_limit from public.subscription_plans where plan_key='free' and is_active and storage_limit_bytes is not null;
  if not found then raise exception 'free plan is unavailable'; end if;
  if exists(select 1 from public.freelancer_profiles where user_id=p_user_id and plan<>'free' and
    ((subscription_status='active' and subscription_expiry is not null and subscription_expiry<=now()) or
     (subscription_status='pending' and subscription_grace_expires_at is not null and subscription_grace_expires_at<=now()))) then
    update public.freelancer_subscriptions set status='expired',updated_at=now()
      where user_id=p_user_id and status in ('active','past_due') and
        (expires_at<=now() or grace_expires_at<=now());
    update public.freelancer_profiles set plan='free',storage_limit=v_free_limit,subscription_status='expired',
      subscription_grace_expires_at=coalesce(subscription_grace_expires_at,subscription_expiry+interval '7 days'),
      subscription_cancel_at_period_end=false,payment_status='failed',updated_at=now() where user_id=p_user_id;
    v_expired:=true;
  end if;
  return v_expired;
end; $$;
revoke all on function public.expire_subscription_if_due(uuid) from public,anon,authenticated;
grant execute on function public.expire_subscription_if_due(uuid) to service_role;

create or replace function public.activate_free_subscription(p_user_id uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_free_limit bigint;
begin
  select storage_limit_bytes into v_free_limit from public.subscription_plans where plan_key='free' and is_active and storage_limit_bytes is not null;
  if not found then raise exception 'free plan is unavailable'; end if;
  update public.freelancer_subscriptions set status='cancelled',updated_at=now() where user_id=p_user_id and status in ('active','past_due');
  update public.freelancer_profiles set plan='free',storage_limit=v_free_limit,subscription_status='active',subscription_started_at=null,
    subscription_expiry=null,subscription_grace_expires_at=null,billing_period_start=null,billing_period_end=null,
    subscription_cancel_at_period_end=false,payment_status='not_required',updated_at=now() where user_id=p_user_id;
end; $$;
revoke all on function public.activate_free_subscription(uuid) from public,anon,authenticated;
grant execute on function public.activate_free_subscription(uuid) to service_role;
grant select,insert,update,delete on public.payment_reminders to service_role;

-- Business team membership is account-scoped, revocable, and never grants access to storage URLs.
create table if not exists public.business_team_members (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users(id) on delete cascade,
  member_user_id uuid references public.users(id) on delete set null,
  invited_email text not null check (invited_email=lower(invited_email)),
  role text not null default 'member' check (role in ('admin','member')),
  status text not null default 'invited' check (status in ('invited','active','revoked','failed')),
  invite_token_hash text unique,
  invite_expires_at timestamptz,
  invited_at timestamptz not null default now(),
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (owner_id is distinct from member_user_id)
);
create unique index if not exists business_team_member_active_email
  on public.business_team_members(owner_id,invited_email) where status in ('invited','active');
create index if not exists business_team_member_user on public.business_team_members(member_user_id) where status='active';
create unique index if not exists business_team_one_active_workspace_per_member
  on public.business_team_members(member_user_id) where status='active';
alter table public.business_team_members enable row level security;
drop policy if exists "team owner and member can read their membership" on public.business_team_members;
create policy "team owner and member can read their membership" on public.business_team_members for select to authenticated
  using (owner_id=auth.uid() or member_user_id=auth.uid());
revoke insert,update,delete on public.business_team_members from anon,authenticated;
grant select on public.business_team_members to authenticated;
grant select,insert,update,delete on public.business_team_members to service_role;

create table if not exists public.business_team_activity (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users(id) on delete cascade,
  member_id uuid references public.business_team_members(id) on delete set null,
  actor_user_id uuid references public.users(id) on delete set null,
  action text not null check (action in ('invite_sent','invite_accepted','invite_failed','member_revoked','workspace_viewed')),
  created_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);
create index if not exists business_team_activity_owner_time on public.business_team_activity(owner_id,created_at desc);
alter table public.business_team_activity enable row level security;
drop policy if exists "team members read workspace activity" on public.business_team_activity;
create policy "team members read workspace activity" on public.business_team_activity for select to authenticated
  using (owner_id=auth.uid() or exists(select 1 from public.business_team_members m where m.owner_id=business_team_activity.owner_id and m.member_user_id=auth.uid() and m.status='active'));
revoke insert,update,delete on public.business_team_activity from anon,authenticated;
grant select on public.business_team_activity to authenticated;
grant select,insert on public.business_team_activity to service_role;

create or replace function public.active_business_team_owner(p_member_user_id uuid)
returns uuid language sql stable security definer set search_path=public,pg_temp as $$
  select m.owner_id from public.business_team_members m
  join public.freelancer_profiles f on f.user_id=m.owner_id
  join public.subscription_plans p on p.plan_key=f.plan and p.team_accounts
  where m.member_user_id=p_member_user_id and m.status='active'
    and f.subscription_status='active' and (f.subscription_expiry is null or f.subscription_expiry>now())
  order by m.accepted_at desc limit 1
$$;
revoke all on function public.active_business_team_owner(uuid) from public,anon,authenticated;
grant execute on function public.active_business_team_owner(uuid) to service_role;

create table if not exists public.support_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  email text not null,
  plan_key text not null,
  priority boolean not null default false,
  subject text not null check (char_length(subject) between 4 and 120),
  message text not null check (char_length(message) between 10 and 5000),
  status text not null default 'open' check (status in ('open','in_progress','resolved','closed')),
  provider_message_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists support_requests_user_time on public.support_requests(user_id,created_at desc);
alter table public.support_requests enable row level security;
drop policy if exists "users read own support requests" on public.support_requests;
create policy "users read own support requests" on public.support_requests for select to authenticated using(user_id=auth.uid());
revoke insert,update,delete on public.support_requests from anon,authenticated;
grant select on public.support_requests to authenticated;
grant select,insert,update on public.support_requests to service_role;

create table if not exists public.client_activity_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  delivery_link_id uuid references public.delivery_links(id) on delete set null,
  event_type text not null check (event_type in ('delivery_viewed','payment_submitted','download_started','download_completed')),
  created_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);
create index if not exists client_activity_project_time on public.client_activity_events(project_id,created_at desc);
alter table public.client_activity_events enable row level security;
drop policy if exists "owners read client activity" on public.client_activity_events;
create policy "owners read client activity" on public.client_activity_events for select to authenticated
  using (exists(select 1 from public.projects p where p.id=project_id and p.owner_id=auth.uid()));
revoke insert,update,delete on public.client_activity_events from anon,authenticated;
grant select on public.client_activity_events to authenticated;
grant select,insert on public.client_activity_events to service_role;

-- Entitlement lookup is shared by every route; service role only, so callers cannot supply a plan.
create or replace function public.get_plan_entitlements(p_user_id uuid)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select to_jsonb(p) - 'created_at' - 'updated_at' - 'razorpay_plan_id'
  from public.freelancer_profiles f join public.subscription_plans p on p.plan_key=f.plan
  where f.user_id=p_user_id and p.is_active
$$;
revoke all on function public.get_plan_entitlements(uuid) from public,anon,authenticated;
grant execute on function public.get_plan_entitlements(uuid) to service_role;

-- Per-file caps apply before R2 presigning and also to the Supabase Storage fallback.
create or replace function public.reserve_r2_storage_upload(
  p_user_id uuid,p_storage_path text,p_staging_key text,p_expected_bytes bigint,p_purpose text
) returns void language plpgsql security definer set search_path=public,storage,pg_temp as $$
declare v_limit bigint; v_used bigint; v_max_file bigint;
begin
  if p_storage_path not like 'r2:' || p_user_id::text || '/%' or p_staging_key not like 'staging/' || p_user_id::text || '/%'
    or p_expected_bytes <= 0 or p_purpose not in ('original','preview','qr') then raise exception 'invalid upload reservation'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,710241));
  select f.storage_limit,pl.max_file_size_bytes into v_limit,v_max_file
    from public.freelancer_profiles f join public.subscription_plans pl on pl.plan_key=f.plan
    where f.user_id=p_user_id and pl.is_active for update of f;
  if not found then raise exception 'PAY2UNLOCK_PROFILE_OR_PLAN_REQUIRED'; end if;
  if exists(select 1 from public.freelancer_profiles where user_id=p_user_id and
    (subscription_status <> 'active' or (subscription_expiry is not null and subscription_expiry <= now())))
    then raise exception 'PAY2UNLOCK_SUBSCRIPTION_EXPIRED'; end if;
  if p_purpose='original' and (v_max_file is null or p_expected_bytes>v_max_file) then raise exception 'PAY2UNLOCK_FILE_SIZE_LIMIT'; end if;
  delete from public.r2_storage_upload_reservations where expires_at <= now();
  select coalesce((select sum(coalesce(public.pay2unlock_storage_object_size(metadata),0)) from storage.objects where bucket_id in ('originals','previews') and name like p_user_id::text || '/%'),0)
    + coalesce((select sum(size_bytes) from public.r2_storage_objects where owner_id=p_user_id),0)
    + coalesce((select sum(expected_bytes) from public.r2_storage_upload_reservations where owner_id=p_user_id and expires_at>now()),0)
    into v_used;
  if v_limit is null or v_used+p_expected_bytes>v_limit then raise exception 'PAY2UNLOCK_QUOTA_EXCEEDED'; end if;
  insert into public.r2_storage_upload_reservations(storage_path,staging_key,owner_id,purpose,expected_bytes)
    values(p_storage_path,p_staging_key,p_user_id,p_purpose,p_expected_bytes);
end; $$;
revoke all on function public.reserve_r2_storage_upload(uuid,text,text,bigint,text) from public,anon,authenticated;
grant execute on function public.reserve_r2_storage_upload(uuid,text,text,bigint,text) to service_role;

create or replace function public.enforce_freelancer_storage_quota()
returns trigger language plpgsql security definer set search_path=public,storage,pg_temp as $$
declare v_user_id uuid; v_limit bigint; v_used bigint; v_new_size bigint; v_plan text; v_max_file bigint;
begin
  if new.bucket_id not in ('originals','previews') then return new; end if;
  v_user_id:=public.pay2unlock_storage_owner(new.name); if v_user_id is null then return new; end if;
  v_new_size:=public.pay2unlock_storage_object_size(new.metadata);
  if v_new_size is null or v_new_size<0 then raise exception using errcode='P0001',message='PAY2UNLOCK_STORAGE_SIZE_UNAVAILABLE'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text,710241));
  select f.plan,f.storage_limit,p.max_file_size_bytes into v_plan,v_limit,v_max_file
    from public.freelancer_profiles f join public.subscription_plans p on p.plan_key=f.plan
    where f.user_id=v_user_id and p.is_active for update of f;
  if not found then raise exception using errcode='P0001',message='PAY2UNLOCK_PROFILE_OR_PLAN_REQUIRED'; end if;
  if exists(select 1 from public.freelancer_profiles where user_id=v_user_id and
    (subscription_status<>'active' or (subscription_expiry is not null and subscription_expiry<=now())))
    then raise exception using errcode='P0001',message='PAY2UNLOCK_SUBSCRIPTION_EXPIRED'; end if;
  if new.bucket_id='originals' and (v_max_file is null or v_new_size>v_max_file) then raise exception using errcode='P0001',message='PAY2UNLOCK_FILE_SIZE_LIMIT'; end if;
  select coalesce((select sum(coalesce(public.pay2unlock_storage_object_size(metadata),0)) from storage.objects where bucket_id in ('originals','previews') and name like v_user_id::text || '/%'),0)
    + coalesce((select sum(size_bytes) from public.r2_storage_objects where owner_id=v_user_id),0)
    + coalesce((select sum(expected_bytes) from public.r2_storage_upload_reservations where owner_id=v_user_id and expires_at>now()),0)
    into v_used;
  if tg_op='UPDATE' then v_used:=greatest(0,v_used-coalesce(public.pay2unlock_storage_object_size(old.metadata),0)); end if;
  if v_limit is null or v_used+v_new_size>v_limit then raise exception using errcode='P0001',message='PAY2UNLOCK_QUOTA_EXCEEDED'; end if;
  return new;
end; $$;
revoke all on function public.enforce_freelancer_storage_quota() from public,anon,authenticated;

-- Link counts and expiration rules are checked atomically, not in the UI.
create or replace function public.create_entitled_delivery_link(p_user_id uuid,p_project_id uuid,p_token_hash text,p_expiry_days integer)
returns timestamptz language plpgsql security definer set search_path=public,pg_temp as $$
declare v_plan public.subscription_plans%rowtype; v_profile public.freelancer_profiles%rowtype; v_start timestamptz; v_exp timestamptz;
begin
  select * into v_profile from public.freelancer_profiles where user_id=p_user_id for update;
  if not found then raise exception 'PAY2UNLOCK_PROFILE_REQUIRED'; end if;
  if v_profile.subscription_status<>'active' or (v_profile.subscription_expiry is not null and v_profile.subscription_expiry<=now()) then raise exception 'PAY2UNLOCK_SUBSCRIPTION_EXPIRED'; end if;
  select * into v_plan from public.subscription_plans where plan_key=v_profile.plan and is_active;
  if not found then raise exception 'PAY2UNLOCK_PLAN_NOT_CONFIGURED'; end if;
  if not exists(select 1 from public.projects where id=p_project_id and owner_id=p_user_id and status='active') then raise exception 'PAY2UNLOCK_PROJECT_NOT_OWNED'; end if;
  if p_expiry_days<0 or (p_expiry_days=0 and v_plan.max_link_expiry_days is not null) or (v_plan.max_link_expiry_days is not null and p_expiry_days>v_plan.max_link_expiry_days) then raise exception 'PAY2UNLOCK_LINK_EXPIRY_LIMIT'; end if;
  v_start:=coalesce(v_profile.billing_period_start,date_trunc('month',now()));
  if v_plan.monthly_delivery_limit is not null and
    (select count(*) from public.delivery_links dl join public.projects pr on pr.id=dl.project_id where pr.owner_id=p_user_id and dl.created_at>=v_start)>=v_plan.monthly_delivery_limit then raise exception 'PAY2UNLOCK_MONTHLY_LINK_LIMIT'; end if;
  if v_plan.active_delivery_limit is not null and
    (select count(*) from public.delivery_links dl join public.projects pr on pr.id=dl.project_id where pr.owner_id=p_user_id and pr.id<>p_project_id and dl.is_active and (dl.expires_at is null or dl.expires_at>now()))>=v_plan.active_delivery_limit then raise exception 'PAY2UNLOCK_ACTIVE_LINK_LIMIT'; end if;
  update public.delivery_links set is_active=false where project_id=p_project_id and is_active=true;
  v_exp:=case when p_expiry_days=0 then null else now()+make_interval(days=>p_expiry_days) end;
  insert into public.delivery_links(project_id,token_hash,is_active,expires_at)
    values(p_project_id,p_token_hash,true,v_exp);
  return v_exp;
end; $$;
revoke all on function public.create_entitled_delivery_link(uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.create_entitled_delivery_link(uuid,uuid,text,integer) to service_role;

create or replace function public.start_delivery_download(p_download_id uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_download public.downloads%rowtype; v_limit integer;
begin
  select * into v_download from public.downloads where id=p_download_id for update;
  if not found or v_download.status<>'authorized' or v_download.expires_at<=now() then raise exception 'PAY2UNLOCK_DOWNLOAD_TICKET_EXPIRED'; end if;
  perform 1 from public.projects where id=v_download.project_id for update;
  if not exists(select 1 from public.projects p join public.delivery_links l on l.project_id=p.id where p.id=v_download.project_id and l.id=v_download.delivery_link_id and p.status='active' and l.is_active and (l.expires_at is null or l.expires_at>now())) then raise exception 'PAY2UNLOCK_DELIVERY_UNAVAILABLE'; end if;
  if not exists(select 1 from public.payment_submissions s join public.payment_requests r on r.id=s.payment_request_id where r.project_id=v_download.project_id and s.status='approved') then raise exception 'PAY2UNLOCK_PAYMENT_NOT_APPROVED'; end if;
  select download_limit into v_limit from public.projects where id=v_download.project_id;
  if v_limit is not null and (select count(*) from public.downloads where project_id=v_download.project_id and status in ('started','completed','interrupted','partial'))>=v_limit then raise exception 'PAY2UNLOCK_DOWNLOAD_LIMIT'; end if;
  update public.downloads set status='started',started_at=now() where id=p_download_id;
end; $$;
revoke all on function public.start_delivery_download(uuid) from public,anon,authenticated;
grant execute on function public.start_delivery_download(uuid) to service_role;

grant select on public.payment_reminders to authenticated;
