-- 040_wallet_reconciliation.sql
-- ============================================================
-- FASE 3 — Rekonsiliasi bulanan dompet vs statement resmi e-wallet.
-- Admin upload/tempel statement bulanan tiap dompet → cocokkan baris vs
-- deposit_mutations → simpan hasil (matched / belum cocok) untuk telusuri
-- selisih & hitung pendapatan/laba real.
--
-- Pencocokan dihitung di klien (web) lalu disimpan via save_wallet_reconciliation.
-- ============================================================

-- 1. Header statement per dompet per bulan
create table if not exists public.wallet_statements (
  id              uuid primary key default gen_random_uuid(),
  branch_id       uuid not null references public.branches (id) on delete cascade,
  source_id       uuid not null references public.deposit_sources (id) on delete cascade,
  period_year     int  not null,
  period_month    int  not null check (period_month between 1 and 12),
  opening_balance numeric(14,2),
  closing_balance numeric(14,2),
  note            text,
  created_by      uuid references public.profiles (id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (source_id, period_year, period_month)
);
alter table public.wallet_statements enable row level security;
drop policy if exists wallet_statements_sel on public.wallet_statements;
create policy wallet_statements_sel on public.wallet_statements for select
  using (public.is_super_admin() or public.is_owner() or branch_id = public.current_branch());

-- 2. Baris statement (denormalisasi branch_id untuk RLS sederhana)
create table if not exists public.wallet_statement_lines (
  id                  uuid primary key default gen_random_uuid(),
  statement_id        uuid not null references public.wallet_statements (id) on delete cascade,
  branch_id           uuid not null references public.branches (id) on delete cascade,
  occurred_at         timestamptz,
  amount              numeric(14,2) not null,           -- signed: + masuk, - keluar
  description         text,
  matched_mutation_id uuid references public.deposit_mutations (id) on delete set null,
  match_status        text not null default 'unmatched'
                        check (match_status in ('matched', 'unmatched', 'ignored')),
  created_at          timestamptz not null default now()
);
create index if not exists wallet_statement_lines_stmt_idx on public.wallet_statement_lines (statement_id);
alter table public.wallet_statement_lines enable row level security;
drop policy if exists wallet_statement_lines_sel on public.wallet_statement_lines;
create policy wallet_statement_lines_sel on public.wallet_statement_lines for select
  using (public.is_super_admin() or public.is_owner() or branch_id = public.current_branch());

-- 3. RPC simpan rekonsiliasi (upsert header + ganti semua baris).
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
      (statement_id, branch_id, occurred_at, amount, description, matched_mutation_id, match_status)
    select
      v_stmt_id,
      p_branch_id,
      nullif(e->>'occurred_at', '')::timestamptz,
      (e->>'amount')::numeric,
      nullif(e->>'description', ''),
      nullif(e->>'matched_mutation_id', '')::uuid,
      coalesce(nullif(e->>'match_status', ''), 'unmatched')
    from jsonb_array_elements(p_lines) e;
  end if;

  return v_stmt_id;
end; $$;
grant execute on function public.save_wallet_reconciliation(uuid, uuid, int, int, numeric, numeric, text, jsonb) to authenticated;
