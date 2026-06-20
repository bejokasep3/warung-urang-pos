-- Tambah kolom active_days = jumlah hari (zona Asia/Jakarta) yang ada transaksi confirmed
-- per cabang, untuk rata-rata pendapatan harian di dashboard owner.
drop function if exists public.branch_overview(timestamptz, timestamptz);

create function public.branch_overview(p_from timestamptz, p_to timestamptz)
returns table (
  branch_id uuid, branch_name text, branch_code text,
  revenue numeric, net_profit numeric, tx_count bigint,
  warung_revenue numeric, konter_revenue numeric,
  active_shift_count bigint, wallet_balance numeric, pending_count bigint,
  active_days bigint
)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not (public.is_admin() or public.is_owner()) then
    raise exception 'Akses ditolak';
  end if;
  return query
    with tx as (
      select
        t.branch_id, t.segment, t.total, t.id,
        (t.created_at at time zone 'Asia/Jakarta')::date as tx_date,
        coalesce(pi.profit, 0) as profit
      from transactions t
      left join (
        select transaction_id, sum((unit_price - unit_cost) * qty) as profit
        from transaction_items group by transaction_id
      ) pi on pi.transaction_id = t.id
      where t.status = 'confirmed'
        and t.created_at >= p_from and t.created_at < p_to
    )
    select
      b.id,
      b.name,
      b.code,
      coalesce(sum(tx.total), 0),
      coalesce(sum(tx.profit), 0),
      count(tx.id),
      coalesce(sum(tx.total) filter (where tx.segment = 'warung'), 0),
      coalesce(sum(tx.total) filter (where tx.segment = 'konter'), 0),
      (select count(*) from shifts s where s.branch_id = b.id and s.status = 'active'),
      (select coalesce(sum(ds.balance), 0) from deposit_sources ds where ds.branch_id = b.id and ds.is_active),
      (select count(*) from transactions t2 where t2.branch_id = b.id and t2.status = 'pending_review'),
      count(distinct tx.tx_date)
    from branches b
    left join tx on tx.branch_id = b.id
    where b.is_active
    group by b.id, b.name, b.code
    order by b.name;
end;
$$;

revoke all on function public.branch_overview(timestamptz, timestamptz) from public;
grant execute on function public.branch_overview(timestamptz, timestamptz) to authenticated;
