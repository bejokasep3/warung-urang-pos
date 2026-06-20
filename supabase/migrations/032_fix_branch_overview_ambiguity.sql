-- 032_fix_branch_overview_ambiguity.sql
-- Redefine branch_overview to fix column reference "branch_id" ambiguity in PL/pgSQL by prefixing tables

create or replace function public.branch_overview(p_from timestamptz, p_to timestamptz)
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
  with konter_tx as (
    select
      t.branch_id,
      coalesce(sum(t.total), 0) as revenue,
      coalesce(sum(pi.profit), 0) as profit,
      count(t.id) as tx_cnt
    from transactions t
    left join (
      select transaction_id, sum((unit_price - unit_cost) * qty) as profit
      from transaction_items group by transaction_id
    ) pi on pi.transaction_id = t.id
    where t.status = 'confirmed'
      and t.segment = 'konter'
      and t.created_at >= p_from and t.created_at < p_to
    group by t.branch_id
  ),
  warung_shifts as (
    select
      s.branch_id,
      coalesce(sum(coalesce(s.closing_cash_warung, 0) - s.opening_cash_warung), 0) as kas_delta
    from public.shifts s
    where s.status = 'closed'
      and s.started_at >= p_from and s.started_at < p_to
    group by s.branch_id
  ),
  warung_setoran as (
    select
      st.branch_id,
      coalesce(sum(st.amount), 0) as setoran
    from public.setoran st
    where st.segment = 'warung'
      and st.occurred_at >= p_from and st.occurred_at < p_to
    group by st.branch_id
  ),
  active_days_agg as (
    -- jumlah hari dengan transaksi confirmed (konter) atau shift closed (warung)
    -- Menggunakan alias t dan s untuk menghindari ambiguitas dengan kolom return branch_id
    select
      x.branch_id,
      count(distinct x.day_str) as active_days
    from (
      select t.branch_id, (t.created_at at time zone 'Asia/Jakarta')::date as day_str
      from public.transactions t
      where t.status = 'confirmed'
        and t.created_at >= p_from and t.created_at < p_to
      union
      select s.branch_id, (s.started_at at time zone 'Asia/Jakarta')::date as day_str
      from public.shifts s
      where s.status = 'closed'
        and s.started_at >= p_from and s.started_at < p_to
    ) x
    group by x.branch_id
  )
  select
    b.id as branch_id,
    b.name as branch_name,
    b.code as branch_code,
    -- total revenue = konter revenue + warung revenue
    (coalesce(k.revenue, 0) + (coalesce(ws.kas_delta, 0) + coalesce(wst.setoran, 0)))::numeric as revenue,
    -- total profit = konter profit + warung profit
    (coalesce(k.profit, 0) + (coalesce(ws.kas_delta, 0) + coalesce(wst.setoran, 0)) * (coalesce(b.warung_margin_pct, 13) / 100))::numeric as net_profit,
    -- total tx count = konter tx count + warung tx count
    (coalesce(k.tx_cnt, 0) + coalesce((
      select count(t.id)
      from public.transactions t
      where t.branch_id = b.id
        and t.status = 'confirmed'
        and t.segment = 'warung'
        and t.created_at >= p_from and t.created_at < p_to
    ), 0))::bigint as tx_count,
    -- warung revenue
    (coalesce(ws.kas_delta, 0) + coalesce(wst.setoran, 0))::numeric as warung_revenue,
    -- konter revenue
    coalesce(k.revenue, 0)::numeric as konter_revenue,
    -- active shift count
    (select count(*) from public.shifts s where s.branch_id = b.id and s.status = 'active')::bigint as active_shift_count,
    -- wallet balance
    (select coalesce(sum(ds.balance), 0) from public.deposit_sources ds where ds.branch_id = b.id and ds.is_active)::numeric as wallet_balance,
    -- pending count
    (select count(*) from public.transactions t2 where t2.branch_id = b.id and t2.status = 'pending_review')::bigint as pending_count,
    -- active days
    coalesce(ad.active_days, 0)::bigint as active_days
  from public.branches b
  left join konter_tx k on k.branch_id = b.id
  left join warung_shifts ws on ws.branch_id = b.id
  left join warung_setoran wst on wst.branch_id = b.id
  left join active_days_agg ad on ad.branch_id = b.id
  where b.is_active
  order by b.name;
end;
$$;

grant execute on function public.branch_overview(timestamptz, timestamptz) to authenticated;
