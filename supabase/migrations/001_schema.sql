-- POS-KITA: skema inti
create extension if not exists pgcrypto;

create type public.user_role as enum ('admin', 'staff');
create type public.product_type as enum ('physical', 'digital');
create type public.shift_status as enum ('active', 'closed');
create type public.tx_source as enum ('manual', 'webhook');
create type public.tx_status as enum ('confirmed', 'pending_review', 'voided');
create type public.payment_method as enum ('cash', 'transfer', 'emoney', 'other');
create type public.deposit_mutation_type as enum ('topup', 'sale', 'adjustment', 'refund');
create type public.webhook_event_status as enum ('matched', 'unmatched', 'ignored');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique,
  display_name text not null,
  role public.user_role not null default 'staff',
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.deposit_sources (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  balance numeric(14,2) not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  type public.product_type not null default 'physical',
  category text,
  price numeric(14,2) not null default 0,
  cost numeric(14,2) not null default 0,
  -- null = stok tidak dilacak
  stock_qty numeric(14,3),
  deposit_source_id uuid references public.deposit_sources (id) on delete set null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.profiles (id),
  status public.shift_status not null default 'active',
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  opening_cash numeric(14,2) not null default 0,
  closing_cash numeric(14,2),
  expected_cash numeric(14,2),
  cash_variance numeric(14,2),
  attendance_photo_path text,
  created_at timestamptz not null default now()
);

create unique index one_active_shift_per_staff
  on public.shifts (staff_id) where (status = 'active');

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid references public.shifts (id) on delete set null,
  staff_id uuid references public.profiles (id),
  source public.tx_source not null default 'manual',
  status public.tx_status not null default 'confirmed',
  total numeric(14,2) not null default 0,
  payment_method public.payment_method not null default 'cash',
  note text,
  created_at timestamptz not null default now()
);

create index transactions_created_idx on public.transactions (created_at desc);
create index transactions_shift_idx on public.transactions (shift_id);
create index transactions_status_idx on public.transactions (status);

create table public.transaction_items (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.transactions (id) on delete cascade,
  product_id uuid references public.products (id),
  -- snapshot agar history tetap utuh walau produk dihapus/diubah
  product_name text not null,
  qty numeric(12,3) not null default 1,
  unit_price numeric(14,2) not null default 0,
  unit_cost numeric(14,2) not null default 0,
  stock_applied boolean not null default false,
  created_at timestamptz not null default now()
);

create index transaction_items_tx_idx on public.transaction_items (transaction_id);

create table public.deposit_mutations (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.deposit_sources (id) on delete cascade,
  -- positif = saldo masuk (topup), negatif = saldo keluar (sale)
  amount numeric(14,2) not null,
  type public.deposit_mutation_type not null,
  transaction_id uuid references public.transactions (id) on delete set null,
  note text,
  created_at timestamptz not null default now()
);

create index deposit_mutations_source_idx on public.deposit_mutations (source_id, created_at desc);

create table public.webhook_rules (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  -- regex case-insensitive yang dicocokkan ke teks payload webhook
  pattern text not null,
  product_id uuid not null references public.products (id) on delete cascade,
  payment_method public.payment_method not null default 'transfer',
  priority int not null default 100,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  raw_payload jsonb not null,
  payload_text text,
  payload_hash text,
  parsed_amount numeric(14,2),
  matched_rule_id uuid references public.webhook_rules (id) on delete set null,
  transaction_id uuid references public.transactions (id) on delete set null,
  status public.webhook_event_status not null default 'unmatched',
  error text,
  created_at timestamptz not null default now()
);

create index webhook_events_hash_idx on public.webhook_events (payload_hash, created_at desc);

create table public.app_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
