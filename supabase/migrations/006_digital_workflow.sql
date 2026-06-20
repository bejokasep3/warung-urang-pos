-- Workflow transaksi digital: 3 dompet, produk preset (pulsa/token),
-- sumber dompet per-transaksi, arah debit/credit, tracking customer_ref.
-- (Referensi — sudah diterapkan ke project lewat MCP. 'preset' ditambahkan
--  di migrasi terpisah karena batasan ALTER TYPE Postgres.)

-- alter type public.pricing_mode add value if not exists 'preset';  -- migrasi terpisah

create table public.product_options (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  label text not null,
  amount numeric(14,2) not null default 0,   -- nominal (pencocokan webhook & tampilan)
  price numeric(14,2) not null default 0,     -- harga jual
  cost numeric(14,2) not null default 0,      -- modal default (0 = diisi webhook)
  sort int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index product_options_product_idx on public.product_options (product_id, sort);
alter table public.product_options enable row level security;
create policy "product_options_select" on public.product_options
  for select to authenticated using (true);
create policy "product_options_admin_write" on public.product_options
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Arah efek saldo dompet: debit (bayar keluar) / credit (terima) / none (fisik)
alter table public.products
  add column balance_effect text not null default 'debit'
  check (balance_effect in ('debit', 'credit', 'none'));
update public.products set balance_effect = 'none' where type = 'physical';

-- Dompet sumber/tujuan per transaksi + referensi tracking (no HP/token)
alter table public.transactions
  add column source_id uuid references public.deposit_sources (id),
  add column customer_ref text;
create index transactions_source_idx on public.transactions (source_id);

-- Staff perlu baca daftar dompet untuk source picker di POS
create policy "deposit_sources_select_all" on public.deposit_sources
  for select to authenticated using (true);

-- Catatan: rework _apply_item_stock / _reverse_item_stock (pakai source_id +
-- balance_effect: debit potong unit_cost, credit tambah unit_price), serta
-- create_sale (signature +p_source_id/p_option_id/p_customer_ref, dukung preset)
-- dan assign_pending_transaction (preset + source) ada di project. Lihat
-- generate_typescript_types untuk signature final, dan dashboard SQL untuk body.
