-- Preserve Razorpay's event timestamp to ignore delayed/out-of-order state changes.
alter table public.razorpay_webhook_events
  add column if not exists event_created_at timestamptz,
  add column if not exists received_at timestamptz not null default now(),
  add column if not exists created_at timestamptz not null default now();
create index if not exists razorpay_webhook_events_processed
  on public.razorpay_webhook_events(processed_at,created_at desc);
