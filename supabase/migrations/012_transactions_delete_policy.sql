-- Admin boleh hapus transaksi pending_review dari webhook (salah terbaca, bukan omset)
-- Scoped ke cabang; super-admin bebas. Void tetap dipakai untuk confirmed.
create policy "transactions_admin_delete"
  on public.transactions
  for delete
  to authenticated
  using (
    status = 'pending_review'
    and source = 'webhook'
    and (is_super_admin() or (is_admin() and branch_id = current_branch()))
  );
