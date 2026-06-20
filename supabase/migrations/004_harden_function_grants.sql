-- Kunci akses fungsi:
-- - Helper internal & fungsi trigger: tidak boleh dipanggil via API sama sekali
-- - RPC user-facing: hanya untuk user login (authenticated), bukan anon

revoke execute on function public._apply_item_stock(uuid) from public, anon, authenticated;
revoke execute on function public._reverse_item_stock(uuid) from public, anon, authenticated;
revoke execute on function public.trg_item_inserted() from public, anon, authenticated;
revoke execute on function public.trg_tx_status_changed() from public, anon, authenticated;

revoke execute on function public.is_admin() from public, anon;
revoke execute on function public.start_shift(numeric, text) from public, anon;
revoke execute on function public.close_shift(uuid, numeric) from public, anon;
revoke execute on function public.create_sale(uuid, numeric, public.payment_method, numeric, text) from public, anon;
revoke execute on function public.void_transaction(uuid) from public, anon;
revoke execute on function public.assign_pending_transaction(uuid, uuid, numeric) from public, anon;
revoke execute on function public.adjust_deposit(uuid, numeric, public.deposit_mutation_type, text) from public, anon;
revoke execute on function public.revenue_series(timestamptz, timestamptz) from public, anon;
revoke execute on function public.shift_leaderboard(timestamptz, timestamptz) from public, anon;

grant execute on function public.is_admin() to authenticated;
grant execute on function public.start_shift(numeric, text) to authenticated;
grant execute on function public.close_shift(uuid, numeric) to authenticated;
grant execute on function public.create_sale(uuid, numeric, public.payment_method, numeric, text) to authenticated;
grant execute on function public.void_transaction(uuid) to authenticated;
grant execute on function public.assign_pending_transaction(uuid, uuid, numeric) to authenticated;
grant execute on function public.adjust_deposit(uuid, numeric, public.deposit_mutation_type, text) to authenticated;
grant execute on function public.revenue_series(timestamptz, timestamptz) to authenticated;
grant execute on function public.shift_leaderboard(timestamptz, timestamptz) to authenticated;

-- Fungsi baru ke depannya tidak otomatis bisa dieksekusi publik
alter default privileges in schema public revoke execute on functions from public, anon;
