-- Tandai transaksi webhook pending_review sebagai "bukan transaksi":
-- tambah saldo dompet (deposit_sources) + catat deposit_mutations (topup),
-- lalu void transaksinya supaya tidak dihitung omset.
create or replace function public.resolve_pending_as_deposit(
  p_tx_id uuid,
  p_source_id uuid,
  p_amount numeric,
  p_note text default null
)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_tx transactions%rowtype;
  v_src deposit_sources%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Hanya admin';
  end if;

  select * into v_tx from transactions where id = p_tx_id for update;
  if not found or v_tx.status <> 'pending_review' then
    raise exception 'Transaksi tidak ditemukan atau bukan pending review';
  end if;

  -- Scoping cabang: super-admin bebas; admin cabang hanya cabangnya
  if not public.is_super_admin()
     and v_tx.branch_id is distinct from public.current_branch() then
    raise exception 'Transaksi di luar cabang Anda';
  end if;

  select * into v_src from deposit_sources where id = p_source_id;
  if not found or v_src.branch_id is distinct from v_tx.branch_id then
    raise exception 'Dompet tidak ditemukan / beda cabang';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'Nominal tidak valid';
  end if;

  -- Tambah saldo + catat mutasi (positif = masuk)
  update deposit_sources set balance = balance + p_amount where id = p_source_id;
  insert into deposit_mutations (source_id, amount, type, transaction_id, note)
    values (p_source_id, p_amount, 'topup', p_tx_id,
            coalesce(nullif(btrim(p_note), ''), 'Pengisian saldo (bukan transaksi)'));

  -- Buang item sementara yang belum apply, lalu void transaksi
  delete from transaction_items where transaction_id = p_tx_id and not stock_applied;
  update transactions set status = 'voided' where id = p_tx_id;
end;
$$;

grant execute on function public.resolve_pending_as_deposit(uuid, uuid, numeric, text) to authenticated;
