-- 039_shift_wallet_counts.sql
-- ============================================================
-- FASE 2 — Checkpoint saldo dompet harian saat tutup shift.
-- Operator memasukkan saldo NYATA tiap dompet (dibaca dari app e-wallet di HP).
-- App mencatat expected (saldo POS saat tutup) vs counted (saldo nyata) + variance,
-- ter-attribute ke shift/operator. KEPUTUSAN USER: CATAT SELISIH SAJA — saldo POS
-- (deposit_sources.balance) TIDAK di-override, supaya akar masalah tetap bisa
-- ditelusuri di rekonsiliasi bulanan (Fase 3).
-- ============================================================

-- 1. Tabel checkpoint
create table if not exists public.shift_wallet_counts (
  id               uuid primary key default gen_random_uuid(),
  shift_id         uuid not null references public.shifts (id) on delete cascade,
  source_id        uuid not null references public.deposit_sources (id) on delete cascade,
  branch_id        uuid not null references public.branches (id) on delete cascade,
  expected_balance numeric(14,2) not null,
  counted_balance  numeric(14,2) not null,
  variance         numeric(14,2) not null,
  created_at       timestamptz not null default now(),
  unique (shift_id, source_id)
);
create index if not exists shift_wallet_counts_shift_idx on public.shift_wallet_counts (shift_id);

alter table public.shift_wallet_counts enable row level security;
drop policy if exists shift_wallet_counts_sel on public.shift_wallet_counts;
create policy shift_wallet_counts_sel on public.shift_wallet_counts for select
  using (public.is_super_admin() or public.is_owner() or branch_id = public.current_branch());

-- 2. Perluas close_shift dengan param p_wallet_counts (jsonb array of {source_id, counted}).
--    Drop signature lama (5 arg) dulu agar tidak menimbulkan overload ambigu.
drop function if exists public.close_shift(uuid, numeric, numeric, numeric, numeric);

create or replace function public.close_shift(
  p_shift_id            uuid,
  p_closing_cash        numeric,
  p_closing_cash_warung numeric default 0,
  p_expense_konter      numeric default 0,
  p_expense_warung      numeric default 0,
  p_wallet_counts       jsonb   default '[]'::jsonb
) returns shifts
language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_shift           shifts%rowtype;
  v_cash_warung     numeric;
  v_laci_bal_konter numeric;
  v_laci_bal_warung numeric;
begin
  select * into v_shift from shifts where id = p_shift_id for update;
  if not found then raise exception 'Shift tidak ditemukan'; end if;
  if v_shift.staff_id <> auth.uid() and not public.is_admin() then
    raise exception 'Bukan shift Anda';
  end if;
  if v_shift.status = 'closed' then raise exception 'Shift sudah ditutup'; end if;

  -- Saldo laci dari ledger SEBELUM gerakan penutupan (lihat migration 038).
  select balance into v_laci_bal_konter
    from public.cash_accounts
    where branch_id = v_shift.branch_id and segment = 'konter' and kind = 'laci';
  select balance into v_laci_bal_warung
    from public.cash_accounts
    where branch_id = v_shift.branch_id and segment = 'warung' and kind = 'laci';

  select coalesce(sum(total), 0) into v_cash_warung from transactions
    where shift_id = p_shift_id and status = 'confirmed'
      and payment_method = 'cash' and segment = 'warung';

  update shifts set
    status               = 'closed',
    ended_at             = now(),
    closing_cash         = p_closing_cash,
    closing_cash_warung  = p_closing_cash_warung,
    expense_konter       = coalesce(p_expense_konter, 0),
    expense_warung       = coalesce(p_expense_warung, 0),
    expected_cash        = coalesce(v_laci_bal_konter, 0),
    expected_cash_warung = opening_cash_warung + v_cash_warung,
    cash_variance        = p_closing_cash - coalesce(v_laci_bal_konter, 0),
    cash_variance_warung = p_closing_cash_warung - (opening_cash_warung + v_cash_warung)
  where id = p_shift_id
  returning * into v_shift;

  -- KONTER
  perform public._cash_move(v_shift.branch_id, 'konter', 'laci',    -coalesce(v_laci_bal_konter, 0), 'shift_close', v_shift.id);
  perform public._cash_move(v_shift.branch_id, 'konter', 'brankas', +v_shift.closing_cash,           'shift_close', v_shift.id);
  if coalesce(v_shift.expense_konter, 0) > 0 then
    perform public._cash_move(v_shift.branch_id, 'konter', 'brankas', -v_shift.expense_konter, 'shift_close', v_shift.id);
  end if;

  -- WARUNG
  perform public._cash_move(v_shift.branch_id, 'warung', 'laci',    -coalesce(v_laci_bal_warung, 0), 'shift_close', v_shift.id);
  perform public._cash_move(v_shift.branch_id, 'warung', 'brankas', +v_shift.closing_cash_warung,    'shift_close', v_shift.id);
  if coalesce(v_shift.expense_warung, 0) > 0 then
    perform public._cash_move(v_shift.branch_id, 'warung', 'brankas', -v_shift.expense_warung, 'shift_close', v_shift.id);
  end if;

  -- CHECKPOINT SALDO DOMPET (catat selisih saja; TIDAK override deposit_sources.balance).
  if p_wallet_counts is not null and jsonb_typeof(p_wallet_counts) = 'array' then
    insert into public.shift_wallet_counts
      (shift_id, source_id, branch_id, expected_balance, counted_balance, variance)
    select
      v_shift.id,
      ds.id,
      v_shift.branch_id,
      coalesce(ds.balance, 0),
      (e->>'counted')::numeric,
      (e->>'counted')::numeric - coalesce(ds.balance, 0)
    from jsonb_array_elements(p_wallet_counts) e
    join public.deposit_sources ds
      on ds.id = (e->>'source_id')::uuid and ds.branch_id = v_shift.branch_id
    where e ? 'counted' and (e->>'counted') is not null and (e->>'counted') <> ''
    on conflict (shift_id, source_id) do update set
      expected_balance = excluded.expected_balance,
      counted_balance  = excluded.counted_balance,
      variance         = excluded.variance;
  end if;

  return v_shift;
end; $function$;

grant execute on function public.close_shift(uuid, numeric, numeric, numeric, numeric, jsonb) to authenticated;
