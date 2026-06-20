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
  konter_expense numeric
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
    shift_exp as (
      select
        (s.started_at at time zone 'Asia/Jakarta')::date as day,
        coalesce(sum(s.expense_warung), 0) as warung_expense,
        coalesce(sum(s.expense_konter), 0) as konter_expense
      from shifts s
      where s.status = 'closed'
        and s.started_at >= v_from
        and s.started_at <  v_to
        and (v_bid is null or s.branch_id = v_bid)
      group by 1
    )
    select
      d.day,
      coalesce(w.omset,           0) as warung_omset,
      coalesce(w.tx_cnt,          0) as warung_tx,
      coalesce(k.omset,           0) as konter_omset,
      coalesce(k.profit,          0) as konter_profit,
      coalesce(k.tx_cnt,          0) as konter_tx,
      coalesce(se.warung_expense, 0) as warung_expense,
      coalesce(se.konter_expense, 0) as konter_expense
    from days d
    left join tx_agg w    on w.day  = d.day and w.segment = 'warung'
    left join tx_agg k    on k.day  = d.day and k.segment = 'konter'
    left join shift_exp se on se.day = d.day
    order by d.day;
end;
$$;

grant execute on function public.report_monthly(int, int, uuid) to authenticated;
