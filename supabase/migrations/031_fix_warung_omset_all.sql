-- 031_fix_warung_omset_all.sql
-- Redefine revenue_series, segment_summary, and branch_overview to remove expense_warung from warung omset calculations

-- 1. Redefine revenue_series
create or replace function public.revenue_series(
  p_from timestamptz, p_to timestamptz, p_branch_id uuid default null
)
returns table (day date, revenue numeric, net_profit numeric, tx_count bigint)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not (public.is_admin() or public.is_owner()) then
    raise exception 'Akses ditolak';
  end if;

  return query
  with days as (
    select d::date as day
    from generate_series(p_from at time zone 'Asia/Jakarta', (p_to - interval '1 second') at time zone 'Asia/Jakarta', interval '1 day') as d
  ),
  -- 1. Konter data dari transactions
  konter_daily as (
    select
      (t.created_at at time zone 'Asia/Jakarta')::date as day,
      coalesce(sum(t.total), 0) as revenue,
      coalesce(sum(p.profit), 0) as profit,
      count(t.id) as tx_cnt
    from transactions t
    left join (
      select transaction_id, sum((unit_price - unit_cost) * qty) as profit
      from transaction_items group by transaction_id
    ) p on p.transaction_id = t.id
    where t.status = 'confirmed'
      and t.segment = 'konter'
      and t.created_at >= p_from and t.created_at < p_to
      and (p_branch_id is null or t.branch_id = p_branch_id)
    group by 1
  ),
  -- 2. Warung data dari shifts + setoran (tanpa ditambah belanja)
  warung_shifts as (
    select
      (s.started_at at time zone 'Asia/Jakarta')::date as day,
      s.branch_id,
      coalesce(sum(coalesce(s.closing_cash_warung, 0) - s.opening_cash_warung), 0) as kas_delta
    from shifts s
    where s.status = 'closed'
      and s.started_at >= p_from and s.started_at < p_to
      and (p_branch_id is null or s.branch_id = p_branch_id)
    group by 1, 2
  ),
  warung_setoran as (
    select
      (st.occurred_at at time zone 'Asia/Jakarta')::date as day,
      st.branch_id,
      coalesce(sum(st.amount), 0) as setoran
    from setoran st
    where st.segment = 'warung'
      and st.occurred_at >= p_from and st.occurred_at < p_to
      and (p_branch_id is null or st.branch_id = p_branch_id)
    group by 1, 2
  ),
  warung_branches as (
    select id, coalesce(warung_margin_pct, 13) as margin_pct
    from branches
    where (p_branch_id is null or id = p_branch_id)
  ),
  warung_daily_by_branch as (
    select
      d.day,
      b.id as branch_id,
      (coalesce(s.kas_delta, 0) + coalesce(st.setoran, 0)) as revenue,
      (coalesce(s.kas_delta, 0) + coalesce(st.setoran, 0)) * (b.margin_pct / 100) as profit
    from days d
    cross join warung_branches b
    left join warung_shifts s on s.day = d.day and s.branch_id = b.id
    left join warung_setoran st on st.day = d.day and st.branch_id = b.id
  ),
  warung_daily as (
    select
      wd.day,
      sum(wd.revenue) as revenue,
      sum(wd.profit) as profit
    from warung_daily_by_branch wd
    group by wd.day
  )
  select
    d.day,
    coalesce(k.revenue, 0) + coalesce(w.revenue, 0) as revenue,
    coalesce(k.profit, 0) + coalesce(w.profit, 0) as net_profit,
    coalesce(k.tx_cnt, 0)::bigint as tx_count
  from days d
  left join konter_daily k on k.day = d.day
  left join warung_daily w on w.day = d.day
  order by d.day;
end;
$$;

grant execute on function public.revenue_series(timestamptz, timestamptz, uuid) to authenticated;


-- 2. Redefine segment_summary
create or replace function public.segment_summary(
  p_from timestamptz, p_to timestamptz, p_branch_id uuid default null
)
returns table (segment text, revenue numeric, net_profit numeric, tx_count bigint)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not (public.is_admin() or public.is_owner()) then
    raise exception 'Akses ditolak';
  end if;

  return query
  with warung_shifts as (
    select
      s.branch_id,
      coalesce(sum(coalesce(s.closing_cash_warung, 0) - s.opening_cash_warung), 0) as kas_delta
    from shifts s
    where s.status = 'closed'
      and s.started_at >= p_from and s.started_at < p_to
      and (p_branch_id is null or s.branch_id = p_branch_id)
    group by 1
  ),
  warung_setoran as (
    select
      st.branch_id,
      coalesce(sum(st.amount), 0) as setoran
    from setoran st
    where st.segment = 'warung'
      and st.occurred_at >= p_from and st.occurred_at < p_to
      and (p_branch_id is null or st.branch_id = p_branch_id)
    group by 1
  ),
  warung_branches as (
    select id, coalesce(warung_margin_pct, 13) as margin_pct
    from branches
    where (p_branch_id is null or id = p_branch_id)
  ),
  warung_by_branch as (
    select
      b.id as branch_id,
      (coalesce(s.kas_delta, 0) + coalesce(st.setoran, 0)) as revenue,
      (coalesce(s.kas_delta, 0) + coalesce(st.setoran, 0)) * (b.margin_pct / 100) as profit
    from warung_branches b
    left join warung_shifts s on s.branch_id = b.id
    left join warung_setoran st on s.branch_id = b.id
  )
  -- 1. Konter segment dari transactions
  select
    'konter'::text as segment,
    coalesce(sum(t.total), 0) as revenue,
    coalesce(sum(p.profit), 0) as net_profit,
    count(t.id)::bigint as tx_count
  from transactions t
  left join (
    select transaction_id, sum((unit_price - unit_cost) * qty) as profit
    from transaction_items group by transaction_id
  ) p on p.transaction_id = t.id
  where t.status = 'confirmed'
    and t.segment = 'konter'
    and t.created_at >= p_from and t.created_at < p_to
    and (p_branch_id is null or t.branch_id = p_branch_id)

  union all

  -- 2. Warung segment dari CTE
  select
    'warung'::text as segment,
    coalesce(sum(wb.revenue), 0) as revenue,
    coalesce(sum(wb.profit), 0) as net_profit,
    coalesce((
      select count(t.id)::bigint
      from transactions t
      where t.status = 'confirmed'
        and t.segment = 'warung'
        and t.created_at >= p_from and t.created_at < p_to
        and (p_branch_id is null or t.branch_id = p_branch_id)
    ), 0)::bigint as tx_count
  from warung_by_branch wb;
end;
$$;

grant execute on function public.segment_summary(timestamptz, timestamptz, uuid) to authenticated;


-- 3. Redefine branch_overview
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
    from shifts s
    where s.status = 'closed'
      and s.started_at >= p_from and s.started_at < p_to
    group by s.branch_id
  ),
  warung_setoran as (
    select
      st.branch_id,
      coalesce(sum(st.amount), 0) as setoran
    from setoran st
    where st.segment = 'warung'
      and st.occurred_at >= p_from and st.occurred_at < p_to
    group by st.branch_id
  ),
  active_days_agg as (
    -- jumlah hari dengan transaksi confirmed (konter) atau shift closed (warung)
    select
      x.branch_id,
      count(distinct x.day_str) as active_days
    from (
      select branch_id, (created_at at time zone 'Asia/Jakarta')::date as day_str
      from transactions
      where status = 'confirmed'
        and created_at >= p_from and created_at < p_to
      union
      select branch_id, (started_at at time zone 'Asia/Jakarta')::date as day_str
      from shifts
      where status = 'closed'
        and started_at >= p_from and started_at < p_to
    ) x
    group by x.branch_id
  )
  select
    b.id,
    b.name,
    b.code,
    -- total revenue = konter revenue + warung revenue
    (coalesce(k.revenue, 0) + (coalesce(ws.kas_delta, 0) + coalesce(wst.setoran, 0)))::numeric as revenue,
    -- total profit = konter profit + warung profit
    (coalesce(k.profit, 0) + (coalesce(ws.kas_delta, 0) + coalesce(wst.setoran, 0)) * (coalesce(b.warung_margin_pct, 13) / 100))::numeric as net_profit,
    -- total tx count = konter tx count + warung tx count
    (coalesce(k.tx_cnt, 0) + coalesce((
      select count(t.id)
      from transactions t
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
    (select count(*) from shifts s where s.branch_id = b.id and s.status = 'active')::bigint as active_shift_count,
    -- wallet balance
    (select coalesce(sum(ds.balance), 0) from deposit_sources ds where ds.branch_id = b.id and ds.is_active)::numeric as wallet_balance,
    -- pending count
    (select count(*) from transactions t2 where t2.branch_id = b.id and t2.status = 'pending_review')::bigint as pending_count,
    -- active days
    coalesce(ad.active_days, 0)::bigint as active_days
  from branches b
  left join konter_tx k on k.branch_id = b.id
  left join warung_shifts ws on ws.branch_id = b.id
  left join warung_setoran wst on wst.branch_id = b.id
  left join active_days_agg ad on ad.branch_id = b.id
  where b.is_active
  order by b.name;
end;
$$;

grant execute on function public.branch_overview(timestamptz, timestamptz) to authenticated;
