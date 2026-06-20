-- warung_omset kini kas-derived: (closing_warung - opening_warung + expense_warung) per shift + setoran warung
-- tambah: warung_setoran, konter_setoran, warung_opening, warung_closing, konter_opening, konter_closing
drop function if exists public.report_monthly(int, int, uuid);

create or replace function public.report_monthly(
  p_year      int,
  p_month     int,
  p_branch_id uuid default null
)
returns table (
  day            date,
  warung_omset   numeric,
  warung_tx      bigint,
  konter_omset   numeric,
  konter_profit  numeric,
  konter_tx      bigint,
  warung_expense numeric,
  konter_expense numeric,
  warung_setoran numeric,
  konter_setoran numeric,
  warung_opening numeric,
  warung_closing numeric,
  konter_opening numeric,
  konter_closing numeric
)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_from timestamptz;
  v_to   timestamptz;
  v_bid  uuid;
begin
  if not (public.is_admin() or public.is_owner()) then
    raise exception 'Akses ditolak';
  end if;

  v_from := (make_date(p_year, p_month, 1)::text || ' 00:00:00 Asia/Jakarta')::timestamptz;
  v_to   := (v_from + interval '1 month');

  v_bid := p_branch_id;
  if v_bid is null and not (public.is_super_admin() or public.is_owner()) then
    v_bid := public.current_branch();
  end if;

  return query
  with days as (
    select d::date as day
    from generate_series(v_from, v_to - interval '1 day', interval '1 day') as d
  ),
  tx_agg as (
    select
      (t.created_at at time zone 'Asia/Jakarta')::date as day,
      t.segment,
      sum(t.total) as omset,
      count(t.id)  as tx_cnt,
      coalesce(
        sum(
          (select sum((ti.unit_price - ti.unit_cost) * ti.qty)
           from transaction_items ti
           where ti.transaction_id = t.id)
        ), 0
      ) as profit
    from transactions t
    where t.status = 'confirmed'
      and t.created_at >= v_from
      and t.created_at <  v_to
      and (v_bid is null or t.branch_id = v_bid)
    group by 1, 2
  ),
  -- expense per hari + kas_delta warung untuk omset kas-derived
  shift_agg as (
    select
      (s.started_at at time zone 'Asia/Jakarta')::date as day,
      coalesce(sum(s.expense_warung), 0) as warung_expense,
      coalesce(sum(s.expense_konter), 0) as konter_expense,
      coalesce(sum(coalesce(s.closing_cash_warung, 0) - s.opening_cash_warung + s.expense_warung), 0) as warung_kas_delta
    from shifts s
    where s.status = 'closed'
      and s.started_at >= v_from
      and s.started_at <  v_to
      and (v_bid is null or s.branch_id = v_bid)
    group by 1
  ),
  -- shift pertama tiap hari (opening)
  shift_first as (
    select distinct on ((started_at at time zone 'Asia/Jakarta')::date)
      (started_at at time zone 'Asia/Jakarta')::date as day,
      opening_cash_warung,
      opening_cash
    from shifts
    where status = 'closed'
      and started_at >= v_from and started_at < v_to
      and (v_bid is null or branch_id = v_bid)
    order by (started_at at time zone 'Asia/Jakarta')::date, started_at asc
  ),
  -- shift terakhir tiap hari (closing)
  shift_last as (
    select distinct on ((started_at at time zone 'Asia/Jakarta')::date)
      (started_at at time zone 'Asia/Jakarta')::date as day,
      closing_cash_warung,
      closing_cash
    from shifts
    where status = 'closed'
      and started_at >= v_from and started_at < v_to
      and (v_bid is null or branch_id = v_bid)
    order by (started_at at time zone 'Asia/Jakarta')::date, started_at desc
  ),
  -- setoran per hari per segmen
  setoran_agg as (
    select
      (s.occurred_at at time zone 'Asia/Jakarta')::date as day,
      coalesce(sum(s.amount) filter (where s.segment = 'warung'), 0) as warung_setoran,
      coalesce(sum(s.amount) filter (where s.segment = 'konter'), 0) as konter_setoran
    from setoran s
    where s.occurred_at >= v_from and s.occurred_at < v_to
      and (v_bid is null or s.branch_id = v_bid)
    group by 1
  )
  select
    d.day,
    coalesce(sa.warung_kas_delta, 0) + coalesce(st.warung_setoran, 0) as warung_omset,
    coalesce(w.tx_cnt, 0)           as warung_tx,
    coalesce(k.omset,  0)           as konter_omset,
    coalesce(k.profit, 0)           as konter_profit,
    coalesce(k.tx_cnt, 0)           as konter_tx,
    coalesce(sa.warung_expense, 0)  as warung_expense,
    coalesce(sa.konter_expense, 0)  as konter_expense,
    coalesce(st.warung_setoran, 0)  as warung_setoran,
    coalesce(st.konter_setoran, 0)  as konter_setoran,
    sf.opening_cash_warung          as warung_opening,
    sl.closing_cash_warung          as warung_closing,
    sf.opening_cash                 as konter_opening,
    sl.closing_cash                 as konter_closing
  from days d
  left join tx_agg w       on w.day  = d.day and w.segment = 'warung'
  left join tx_agg k       on k.day  = d.day and k.segment = 'konter'
  left join shift_agg sa   on sa.day = d.day
  left join shift_first sf on sf.day = d.day
  left join shift_last sl  on sl.day = d.day
  left join setoran_agg st on st.day = d.day
  order by d.day;
end;
$$;

grant execute on function public.report_monthly(int, int, uuid) to authenticated;
