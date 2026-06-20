-- POS-KITA: RLS, storage bucket absensi, dan realtime

alter table public.profiles enable row level security;
alter table public.deposit_sources enable row level security;
alter table public.products enable row level security;
alter table public.shifts enable row level security;
alter table public.transactions enable row level security;
alter table public.transaction_items enable row level security;
alter table public.deposit_mutations enable row level security;
alter table public.webhook_rules enable row level security;
alter table public.webhook_events enable row level security;
alter table public.app_settings enable row level security;

-- profiles: semua user login bisa lihat (untuk nama di UI), tulis hanya admin
create policy "profiles_select" on public.profiles
  for select to authenticated using (true);
create policy "profiles_admin_write" on public.profiles
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- products: staff lihat produk aktif, admin penuh
create policy "products_select" on public.products
  for select to authenticated using (is_active or public.is_admin());
create policy "products_admin_write" on public.products
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- deposit sources & mutasi: admin saja (staff tidak perlu lihat saldo deposit)
create policy "deposit_sources_admin" on public.deposit_sources
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "deposit_mutations_admin" on public.deposit_mutations
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- shifts: staff lihat shift sendiri, admin semua; tulis lewat RPC + update foto sendiri
create policy "shifts_select" on public.shifts
  for select to authenticated using (staff_id = auth.uid() or public.is_admin());
create policy "shifts_update_own_active" on public.shifts
  for update to authenticated
  using (staff_id = auth.uid() and status = 'active')
  with check (staff_id = auth.uid());
create policy "shifts_admin_write" on public.shifts
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- transactions: staff lihat transaksi sendiri + antrian review webhook; tulis lewat RPC
create policy "transactions_select" on public.transactions
  for select to authenticated
  using (
    public.is_admin()
    or staff_id = auth.uid()
    or (source = 'webhook' and status = 'pending_review')
  );

-- transaction_items: ikut visibilitas transaksi induknya
create policy "transaction_items_select" on public.transaction_items
  for select to authenticated
  using (
    exists (
      select 1 from public.transactions t
      where t.id = transaction_id
        and (
          public.is_admin()
          or t.staff_id = auth.uid()
          or (t.source = 'webhook' and t.status = 'pending_review')
        )
    )
  );

-- webhook: admin saja
create policy "webhook_rules_admin" on public.webhook_rules
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "webhook_events_admin" on public.webhook_events
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- app_settings: admin saja (berisi webhook secret)
create policy "app_settings_admin" on public.app_settings
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ── Storage: bucket privat untuk foto absensi ────────────────────────────
insert into storage.buckets (id, name, public)
values ('attendance', 'attendance', false)
on conflict (id) do nothing;

create policy "attendance_upload_own_folder" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'attendance'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "attendance_read_own_or_admin" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'attendance'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );

-- ── Realtime untuk dashboard admin ───────────────────────────────────────
alter publication supabase_realtime add table public.transactions;
alter publication supabase_realtime add table public.shifts;
