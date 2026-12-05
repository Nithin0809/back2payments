-- Razorpay subscription provider state. Existing manual UPI subscription/payment
-- history is preserved and stays separate from delivery payments.

alter table public.freelancer_subscriptions
  add column if not exists provider text not null default 'manual',
  add column if not exists provider_subscription_id text,
  add column if not exists cancel_at_period_end boolean not null default false,
  add column if not exists pending_plan_key text references public.subscription_plans(plan_key),
  add column if not exists pending_monthly_price_inr bigint,
  add column if not exists pending_storage_limit bigint,
  add column if not exists pending_razorpay_plan_id text,
  add column if not exists scheduled_change_at timestamptz,
  add column if not exists billing_period_start timestamptz,
  add column if not exists billing_period_end timestamptz,
  add column if not exists last_payment_id text,
  add column if not exists failure_count integer not null default 0,
  add column if not exists last_provider_event_at timestamptz;

alter table public.freelancer_subscriptions
  drop constraint if exists freelancer_subscriptions_status_check;
alter table public.freelancer_subscriptions
  add constraint freelancer_subscriptions_status_check
  check (status in ('pending','active','past_due','expired','superseded','cancelled','completed'));

create unique index if not exists freelancer_subscriptions_provider_id_unique
  on public.freelancer_subscriptions(provider,provider_subscription_id)
  where provider_subscription_id is not null;

create table if not exists public.razorpay_webhook_events (
  event_id text primary key,
  event_type text not null,
  payload jsonb not null,
  event_created_at timestamptz,
  processed_at timestamptz,
  received_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table public.razorpay_webhook_events
  add column if not exists event_created_at timestamptz,
  add column if not exists received_at timestamptz not null default now(),
  add column if not exists created_at timestamptz not null default now();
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
create index if not exists subscription_payment_events_user_created
  on public.subscription_payment_events(user_id,created_at desc);
alter table public.subscription_payment_events enable row level security;
drop policy if exists "freelancers read own subscription charges" on public.subscription_payment_events;
create policy "freelancers read own subscription charges"
  on public.subscription_payment_events for select to authenticated using (user_id=auth.uid());
revoke insert,update,delete on public.subscription_payment_events from public,anon,authenticated;
grant select on public.subscription_payment_events to authenticated;
grant select,insert,update on public.subscription_payment_events to service_role;

grant select,insert,update on public.freelancer_subscriptions to service_role;
