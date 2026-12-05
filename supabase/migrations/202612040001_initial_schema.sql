create extension if not exists pgcrypto;

create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique,
  full_name text,
  created_at timestamptz not null default now()
);
create table public.freelancer_profiles (
  user_id uuid primary key references public.users(id) on delete cascade,
  display_name text,
  upi_id text,
  upi_qr_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.projects (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null references public.users(id) on delete cascade,
  title text not null check (char_length(title) between 2 and 120), description text not null default '' check (char_length(description) <= 2000),
  price bigint not null check (price > 0 and price <= 10000000), currency text not null default 'INR' check(currency='INR'),
  status text not null default 'active' check (status in ('active','revoked','expired','paid')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.files (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references public.users(id) on delete cascade, storage_path text not null unique,
  name text not null check(char_length(name) between 1 and 255), mime_type text not null, size_bytes bigint not null check(size_bytes between 1 and 262144000),
  sort_order integer not null default 0, created_at timestamptz not null default now(), unique(project_id,sort_order)
);
create table public.previews (
  id uuid primary key default gen_random_uuid(), file_id uuid not null references public.files(id) on delete cascade,
  storage_path text not null, preview_type text not null check(preview_type in ('watermarked_image','watermarked_video','document_cover')),
  watermark_text text not null, created_at timestamptz not null default now(), unique(file_id)
);
create table public.delivery_links (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id) on delete cascade,
  token_hash text not null unique check(char_length(token_hash)=64), is_active boolean not null default true,
  expires_at timestamptz, view_count bigint not null default 0 check(view_count >= 0), last_viewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index delivery_links_project_active on public.delivery_links(project_id,is_active);
create table public.payment_requests (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id) on delete cascade,
  amount bigint not null check(amount > 0), currency text not null default 'INR', status text not null default 'open' check(status in ('open','closed')),
  created_at timestamptz not null default now(), unique(project_id)
);
create table public.payment_submissions (
  id uuid primary key default gen_random_uuid(), payment_request_id uuid not null references public.payment_requests(id) on delete cascade,
  delivery_link_id uuid not null references public.delivery_links(id) on delete cascade,
  payer_name text not null check(char_length(payer_name) between 2 and 100), transaction_reference text not null check(char_length(transaction_reference) between 6 and 40),
  payer_note text check(char_length(payer_note) <= 300), status text not null default 'pending' check(status in ('pending','approved','rejected')),
  submitted_at timestamptz not null default now(), reviewed_at timestamptz, unique(payment_request_id,transaction_reference)
);
create index payment_submissions_status on public.payment_submissions(status,submitted_at desc);
create table public.payment_verifications (
  id uuid primary key default gen_random_uuid(), submission_id uuid not null references public.payment_submissions(id) on delete cascade,
  verifier_id uuid not null references public.users(id), decision text not null check(decision in ('approved','rejected')),
  note text check(char_length(note) <= 500), created_at timestamptz not null default now()
);
create index payment_verifications_submission on public.payment_verifications(submission_id,created_at desc);
create table public.downloads (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id) on delete cascade,
  file_id uuid not null references public.files(id) on delete cascade, delivery_link_id uuid not null references public.delivery_links(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table public.platform_fees (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references public.users(id) on delete cascade, amount bigint not null check(amount >= 0), currency text not null default 'INR',
  status text not null default 'tracked' check(status in ('tracked','invoiced','waived')), note text,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into public.users(id,email,full_name) values(new.id,new.email,new.raw_user_meta_data->>'full_name');
  insert into public.freelancer_profiles(user_id,display_name) values(new.id,new.raw_user_meta_data->>'full_name');
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute procedure public.handle_new_user();

create or replace function public.verify_payment(p_submission_id uuid,p_verifier_id uuid,p_decision text,p_note text default null)
returns void language plpgsql security definer set search_path=public as $$
declare v_owner uuid; v_status text;
begin
  if p_decision not in ('approved','rejected') then raise exception 'invalid decision'; end if;
  select p.owner_id,s.status into v_owner,v_status from public.payment_submissions s join public.payment_requests r on r.id=s.payment_request_id join public.projects p on p.id=r.project_id where s.id=p_submission_id for update of s;
  if v_owner is null or v_owner <> p_verifier_id then raise exception 'forbidden'; end if;
  if v_status <> 'pending' then raise exception 'already reviewed'; end if;
  insert into public.payment_verifications(submission_id,verifier_id,decision,note) values(p_submission_id,p_verifier_id,p_decision,p_note);
  update public.payment_submissions set status=p_decision,reviewed_at=now() where id=p_submission_id;
end $$;
revoke all on function public.verify_payment(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.verify_payment(uuid,uuid,text,text) to service_role;

alter table public.users enable row level security;
alter table public.freelancer_profiles enable row level security;
alter table public.projects enable row level security;
alter table public.files enable row level security;
alter table public.previews enable row level security;
alter table public.delivery_links enable row level security;
alter table public.payment_requests enable row level security;
alter table public.payment_submissions enable row level security;
alter table public.payment_verifications enable row level security;
alter table public.downloads enable row level security;
alter table public.platform_fees enable row level security;

create policy "users read own account" on public.users for select to authenticated using(id=auth.uid());
create policy "users update own account" on public.users for update to authenticated using(id=auth.uid()) with check(id=auth.uid());
create policy "freelancer read own profile" on public.freelancer_profiles for select to authenticated using(user_id=auth.uid());
create policy "freelancer manage own profile" on public.freelancer_profiles for all to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy "owners manage projects" on public.projects for all to authenticated using(owner_id=auth.uid()) with check(owner_id=auth.uid());
create policy "owners manage files" on public.files for all to authenticated using(owner_id=auth.uid()) with check(owner_id=auth.uid());
create policy "owners manage previews" on public.previews for all to authenticated using(exists(select 1 from public.files f where f.id=file_id and f.owner_id=auth.uid())) with check(exists(select 1 from public.files f where f.id=file_id and f.owner_id=auth.uid()));
create policy "owners read delivery links" on public.delivery_links for select to authenticated using(exists(select 1 from public.projects p where p.id=project_id and p.owner_id=auth.uid()));
create policy "owners create delivery links" on public.delivery_links for insert to authenticated with check(exists(select 1 from public.projects p where p.id=project_id and p.owner_id=auth.uid()));
create policy "owners manage payment requests" on public.payment_requests for all to authenticated using(exists(select 1 from public.projects p where p.id=project_id and p.owner_id=auth.uid())) with check(exists(select 1 from public.projects p where p.id=project_id and p.owner_id=auth.uid()));
create policy "owners read payment submissions" on public.payment_submissions for select to authenticated using(exists(select 1 from public.payment_requests r join public.projects p on p.id=r.project_id where r.id=payment_request_id and p.owner_id=auth.uid()));
create policy "owners read verification audit" on public.payment_verifications for select to authenticated using(exists(select 1 from public.payment_submissions s join public.payment_requests r on r.id=s.payment_request_id join public.projects p on p.id=r.project_id where s.id=submission_id and p.owner_id=auth.uid()));
create policy "owners read downloads" on public.downloads for select to authenticated using(exists(select 1 from public.projects p where p.id=project_id and p.owner_id=auth.uid()));
create policy "owners read platform fees" on public.platform_fees for select to authenticated using(owner_id=auth.uid());
create policy "owners create platform fee records" on public.platform_fees for insert to authenticated with check(owner_id=auth.uid());

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('originals','originals',false,262144000,array['application/pdf','image/jpeg','image/png','image/webp','video/mp4','video/quicktime','application/zip']) on conflict(id) do update set public=false,file_size_limit=262144000,allowed_mime_types=excluded.allowed_mime_types;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('previews','previews',false,10485760,array['image/jpeg','image/png','image/webp']) on conflict(id) do update set public=false,file_size_limit=10485760,allowed_mime_types=excluded.allowed_mime_types;
create policy "owners upload original files" on storage.objects for insert to authenticated with check(bucket_id='originals' and (storage.foldername(name))[1]=auth.uid()::text);
create policy "owners remove original files" on storage.objects for delete to authenticated using(bucket_id='originals' and (storage.foldername(name))[1]=auth.uid()::text);
create policy "owners upload preview files" on storage.objects for insert to authenticated with check(bucket_id='previews' and (storage.foldername(name))[1]=auth.uid()::text);
create policy "owners remove preview files" on storage.objects for delete to authenticated using(bucket_id='previews' and (storage.foldername(name))[1]=auth.uid()::text);
-- No public read policy exists; signed download URLs are minted server-side after payment approval.
