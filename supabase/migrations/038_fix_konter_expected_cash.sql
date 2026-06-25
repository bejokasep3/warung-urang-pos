-- 038_fix_konter_expected_cash.sql
-- ============================================================
-- FIX: "Kas seharusnya" konter diambil dari saldo LACI ledger (cash_accounts),
-- bukan dari formula penjumlahan transaksi.
--
-- Latar: formula lama (opening + Σ cash konter [- tarik_tunai]) masih bocor —
-- tarik tunai yang dibayar TUNAI ikut terhitung di Σ cash lalu dikurangi lagi,
-- sehingga over-count sebesar totalnya. Ledger cash_accounts (lewat _apply_item_stock
-- & _cash_move) sudah mencatat SEMUA arah kas dengan benar (penjualan +, tarik tunai -,
-- top-up dompet dari kas -), apa pun payment_method-nya. Jadi saldo laci konter saat
-- tutup shift = "kas seharusnya" yang benar, tanpa celah.
--
-- Keputusan user (2026-06-25):
--   * Expense konter dibayar dari BRANKAS → laci TIDAK dikurangi expense.
--     Maka expected_cash konter = saldo laci ledger (TANPA "- expense").
--   * Warung tetap model omset (tidak diubah).
--
-- Aman terhadap shift aktif: hanya CREATE OR REPLACE fungsi (tanpa lock tabel,
-- tanpa ubah data). Disarankan tetap diterapkan saat tidak ada shift aktif.
-- ============================================================

create or replace function public.close_shift(
  p_shift_id            uuid,
  p_closing_cash        numeric,
  p_closing_cash_warung numeric default 0,
  p_expense_konter      numeric default 0,
  p_expense_warung      numeric default 0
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

  -- Saldo laci dari ledger SEBELUM gerakan penutupan (= opening + semua delta transaksi shift).
  select balance into v_laci_bal_konter
    from public.cash_accounts
    where branch_id = v_shift.branch_id and segment = 'konter' and kind = 'laci';
  select balance into v_laci_bal_warung
    from public.cash_accounts
    where branch_id = v_shift.branch_id and segment = 'warung' and kind = 'laci';

  -- Warung tetap model omset (penjualan tunai), tidak diubah.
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
    -- KONTER: kas seharusnya = saldo laci ledger (sudah menangani tarik tunai, top-up, dll).
    expected_cash        = coalesce(v_laci_bal_konter, 0),
    expected_cash_warung = opening_cash_warung + v_cash_warung,
    cash_variance        = p_closing_cash - coalesce(v_laci_bal_konter, 0),
    cash_variance_warung = p_closing_cash_warung - (opening_cash_warung + v_cash_warung)
  where id = p_shift_id
  returning * into v_shift;

  -- KONTER: laci di-reset ke 0; closing_cash fisik disetor ke brankas; belanja dari brankas
  perform public._cash_move(v_shift.branch_id, 'konter', 'laci',    -coalesce(v_laci_bal_konter, 0), 'shift_close', v_shift.id);
  perform public._cash_move(v_shift.branch_id, 'konter', 'brankas', +v_shift.closing_cash,           'shift_close', v_shift.id);
  if coalesce(v_shift.expense_konter, 0) > 0 then
    perform public._cash_move(v_shift.branch_id, 'konter', 'brankas', -v_shift.expense_konter, 'shift_close', v_shift.id);
  end if;

  -- WARUNG: laci di-reset ke 0; closing_cash fisik disetor ke brankas; belanja dari brankas
  perform public._cash_move(v_shift.branch_id, 'warung', 'laci',    -coalesce(v_laci_bal_warung, 0), 'shift_close', v_shift.id);
  perform public._cash_move(v_shift.branch_id, 'warung', 'brankas', +v_shift.closing_cash_warung,    'shift_close', v_shift.id);
  if coalesce(v_shift.expense_warung, 0) > 0 then
    perform public._cash_move(v_shift.branch_id, 'warung', 'brankas', -v_shift.expense_warung, 'shift_close', v_shift.id);
  end if;

  return v_shift;
end; $function$;
