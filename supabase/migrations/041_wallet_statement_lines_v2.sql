-- 041_wallet_statement_lines_v2.sql
-- ============================================================
-- Rekonsiliasi v2 — impor mutasi DANA (PDF) → laporan editable per hari.
--   FASE 1: simpan jenis terklasifikasi + audit per baris.
--   FASE 2: koreksi ke POS (mutasi dompet backdated) via RPC khusus.
-- Backward-compatible: semua kolom baru nullable / berdefault.
-- ============================================================

-- 1. Kolom tambahan pada baris statement.
alter table public.wallet_statement_lines
  add column if not exists kind         text,           -- transfer/pulsa/token/qris/topup/refund/lainnya
  add column if not exists counterparty text,           -- info lawan transaksi bila terbaca
  add column if not exists raw          text,           -- baris asli PDF (audit)
  add column if not exists is_edited    boolean not null default false;

-- 2. Perbarui RPC simpan rekonsiliasi agar ikut menyimpan kolom baru.
--    Signature TIDAK berubah (grant tetap).
create or replace function public.save_wallet_reconciliation(
  p_branch_id uuid,
  p_source_id uuid,
  p_year      int,
  p_month     int,
  p_opening   numeric,
  p_closing   numeric,
  p_note      text,
  p_lines     jsonb default '[]'::jsonb
) returns uuid
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_stmt_id uuid;
begin
  if not public.is_admin() then raise exception 'Akses ditolak'; end if;
  if not (public.is_super_admin() or p_branch_id = public.current_branch()) then
    raise exception 'Cabang tidak diizinkan';
  end if;
  if not exists (select 1 from public.deposit_sources where id = p_source_id and branch_id = p_branch_id) then
    raise exception 'Dompet tidak ditemukan di cabang ini';
  end if;

  insert into public.wallet_statements
    (branch_id, source_id, period_year, period_month, opening_balance, closing_balance, note, created_by)
  values
    (p_branch_id, p_source_id, p_year, p_month, p_opening, p_closing, p_note, auth.uid())
  on conflict (source_id, period_year, period_month) do update set
    opening_balance = excluded.opening_balance,
    closing_balance = excluded.closing_balance,
    note            = excluded.note,
    updated_at      = now()
  returning id into v_stmt_id;

  delete from public.wallet_statement_lines where statement_id = v_stmt_id;

  if p_lines is not null and jsonb_typeof(p_lines) = 'array' then
    insert into public.wallet_statement_lines
      (statement_id, branch_id, occurred_at, amount, description,
       matched_mutation_id, match_status, kind, counterparty, raw, is_edited)
    select
      v_stmt_id,
      p_branch_id,
      nullif(e->>'occurred_at', '')::timestamptz,
      (e->>'amount')::numeric,
      nullif(e->>'description', ''),
      nullif(e->>'matched_mutation_id', '')::uuid,
      coalesce(nullif(e->>'match_status', ''), 'unmatched'),
      nullif(e->>'kind', ''),
      nullif(e->>'counterparty', ''),
      nullif(e->>'raw', ''),
      coalesce((e->>'is_edited')::boolean, false)
    from jsonb_array_elements(p_lines) e;
  end if;

  return v_stmt_id;
end; $$;
grant execute on function public.save_wallet_reconciliation(uuid, uuid, int, int, numeric, numeric, text, jsonb) to authenticated;

-- 3. FASE 2 — koreksi ke POS: catat mutasi dompet BACKDATED dari baris statement
--    yang belum tercatat. create_sale/adjust_deposit tidak bisa backdate (stempel
--    now() + butuh shift aktif), jadi pakai RPC khusus ini.
create or replace function public.reconcile_apply_correction(
  p_branch_id   uuid,
  p_source_id   uuid,
  p_amount      numeric,        -- signed: + masuk, − keluar (sesuai baris statement)
  p_occurred_at timestamptz,
  p_note        text default null
) returns uuid
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_mut_id uuid;
begin
  if not public.is_admin() then raise exception 'Akses ditolak'; end if;
  if not (public.is_super_admin() or p_branch_id = public.current_branch()) then
    raise exception 'Cabang tidak diizinkan';
  end if;
  if not exists (select 1 from public.deposit_sources where id = p_source_id and branch_id = p_branch_id) then
    raise exception 'Dompet tidak ditemukan di cabang ini';
  end if;
  if p_amount is null or p_amount = 0 then raise exception 'Nominal tidak valid'; end if;

  update public.deposit_sources set balance = balance + p_amount where id = p_source_id;

  insert into public.deposit_mutations (source_id, amount, type, note, created_at)
  values (p_source_id, p_amount, 'adjustment',
          coalesce(p_note, 'Koreksi rekonsiliasi'), coalesce(p_occurred_at, now()))
  returning id into v_mut_id;

  return v_mut_id;
end; $$;
grant execute on function public.reconcile_apply_correction(uuid, uuid, numeric, timestamptz, text) to authenticated;
