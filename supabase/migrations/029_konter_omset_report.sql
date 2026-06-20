-- 029_konter_omset_report.sql
-- 1. Fix close_shift to subtract tarik tunai from expected_cash for konter
create or replace function public.close_shift(
  p_shift_id            uuid,
  p_closing_cash        numeric,
  p_closing_cash_warung numeric default 0,
  p_expense_konter      numeric default 0,
  p_expense_warung      numeric default 0
) returns shifts
language plpgsql security definer set search_path = public as $$
declare
  v_shift       shifts%rowtype;
  v_cash_konter numeric;
  v_cash_warung numeric;
  v_laci_bal_konter numeric;
  v_laci_bal_warung numeric;
  v_tarik_tunai numeric;
begin
  select * into v_shift from shifts where id = p_shift_id for update;
  if not found then raise exception 'Shift tidak ditemukan'; end if;
  if v_shift.staff_id <> auth.uid() and not public.is_admin() then
    raise exception 'Bukan shift Anda';
  end if;
  if v_shift.status = 'closed' then raise exception 'Shift sudah ditutup'; end if;

  select coalesce(sum(total), 0) into v_cash_konter from transactions
    where shift_id = p_shift_id and status = 'confirmed'
      and payment_method = 'cash' and segment = 'konter';
  select coalesce(sum(total), 0) into v_cash_warung from transactions
    where shift_id = p_shift_id and status = 'confirmed'
      and payment_method = 'cash' and segment = 'warung';

  -- Hitung tarik tunai untuk segmen konter (uang keluar dari laci)
  select coalesce(sum(ti.unit_cost * ti.qty), 0) into v_tarik_tunai
  from transactions t
  join transaction_items ti on ti.transaction_id = t.id
  join products p on p.id = ti.product_id
  where t.shift_id = p_shift_id
    and t.status = 'confirmed'
    and t.segment = 'konter'
    and p.balance_effect = 'credit';

  update shifts set
    status               = 'closed',
    ended_at             = now(),
    closing_cash         = p_closing_cash,
    closing_cash_warung  = p_closing_cash_warung,
    expense_konter       = coalesce(p_expense_konter, 0),
    expense_warung       = coalesce(p_expense_warung, 0),
    expected_cash        = opening_cash        + v_cash_konter - v_tarik_tunai,
    expected_cash_warung = opening_cash_warung + v_cash_warung,
    cash_variance        = p_closing_cash        - (opening_cash        + v_cash_konter - v_tarik_tunai),
    cash_variance_warung = p_closing_cash_warung - (opening_cash_warung + v_cash_warung)
  where id = p_shift_id
  returning * into v_shift;

  -- Ambil saldo laci saat ini
  select balance into v_laci_bal_konter from public.cash_accounts where branch_id = v_shift.branch_id and segment = 'konter' and kind = 'laci';
  select balance into v_laci_bal_warung from public.cash_accounts where branch_id = v_shift.branch_id and segment = 'warung' and kind = 'laci';

  -- KONTER: laci di-reset ke 0; fisik closing_cash disetor ke brankas; belanja dikurangi dari brankas
  perform public._cash_move(v_shift.branch_id, 'konter', 'laci',    -coalesce(v_laci_bal_konter, 0), 'shift_close', v_shift.id);
  perform public._cash_move(v_shift.branch_id, 'konter', 'brankas', +v_shift.closing_cash,  'shift_close', v_shift.id);
  if coalesce(v_shift.expense_konter, 0) > 0 then
    perform public._cash_move(v_shift.branch_id, 'konter', 'brankas', -v_shift.expense_konter, 'shift_close', v_shift.id);
  end if;

  -- WARUNG: laci di-reset ke 0; fisik closing_cash disetor ke brankas; belanja dikurangi dari brankas
  perform public._cash_move(v_shift.branch_id, 'warung', 'laci',    -coalesce(v_laci_bal_warung, 0), 'shift_close', v_shift.id);
  perform public._cash_move(v_shift.branch_id, 'warung', 'brankas', +v_shift.closing_cash_warung,  'shift_close', v_shift.id);
  if coalesce(v_shift.expense_warung, 0) > 0 then
    perform public._cash_move(v_shift.branch_id, 'warung', 'brankas', -v_shift.expense_warung, 'shift_close', v_shift.id);
  end if;

  return v_shift;
end; $$;

-- 2. Modify cash_book_monthly to return omset/expense/profit for konter
create or replace function public.cash_book_monthly(
  p_year     int,
  p_month    int,
  p_segment  text,
  p_branch_id uuid default null
)
returns table (
  day      date,
  opening  numeric(14,2),
  cash_in  numeric(14,2),
  cash_out numeric(14,2),
  closing  numeric(14,2)
)
language plpgsql security definer stable
set search_path = public as $$
declare
  v_branch      uuid;
  v_month_start date;
  v_month_end   date;
  v_month_start_tz timestamptz;
  v_month_end_tz   timestamptz;
begin
  if not (public.is_admin() or public.is_owner()) then
    raise exception 'Unauthorized';
  end if;

  v_branch := coalesce(p_branch_id, public.current_branch());

  if not (public.is_super_admin() or public.is_owner() or v_branch = public.current_branch()) then
    raise exception 'Unauthorized';
  end if;

  v_month_start := make_date(p_year, p_month, 1);
  v_month_end   := (v_month_start + interval '1 month')::date;
  v_month_start_tz := (v_month_start::text || ' 00:00:00 Asia/Jakarta')::timestamptz;
  v_month_end_tz   := (v_month_end::text || ' 00:00:00 Asia/Jakarta')::timestamptz;

  if p_segment = 'warung' then
    return query
    with accounts as (
      select ca.id
      from   public.cash_accounts ca
      where  ca.branch_id = v_branch
        and  ca.segment   = p_segment
    ),
    -- Saldo awal bulan dari seluruh cash accounts segmen ini
    pre_bal as (
      select coalesce(sum(x.bal), 0::numeric(14,2)) as total
      from (
        select distinct on (cm.account_id)
          cm.balance_after as bal
        from   public.cash_mutations cm
        where  cm.account_id in (select id from accounts)
          and  cm.created_at  < v_month_start_tz
        order  by cm.account_id, cm.created_at desc
      ) x
    ),
    -- Agregasi harian
    daily_raw as (
      -- 1. Shifts: operational cash_in (closing - opening) and cash_out (expense)
      select
        (s.started_at at time zone 'Asia/Jakarta')::date as day,
        sum(coalesce(s.closing_cash_warung, 0) - s.opening_cash_warung) as cash_in,
        sum(coalesce(s.expense_warung, 0)) as cash_out,
        0::numeric as non_ops_delta
      from shifts s
      where s.status = 'closed'
        and s.branch_id = v_branch
        and s.started_at >= v_month_start_tz
        and s.started_at < v_month_end_tz
      group by 1

      union all

      -- 2. Cash mutations: non-operational adjustments, setoran, etc.
      select
        (cm.created_at at time zone 'Asia/Jakarta')::date as day,
        0::numeric as cash_in,
        0::numeric as cash_out,
        sum(cm.amount) as non_ops_delta
      from cash_mutations cm
      where cm.account_id in (select id from accounts)
        and cm.created_at >= v_month_start_tz
        and cm.created_at < v_month_end_tz
        and cm.type not in ('shift_open', 'shift_close', 'sale', 'void')
      group by 1
    ),
    daily_ops as (
      select
        dr.day,
        sum(dr.cash_in) as cash_in,
        sum(dr.cash_out) as cash_out,
        sum(dr.non_ops_delta) as non_ops_delta
      from daily_raw dr
      group by dr.day
    ),
    all_days as (
      select d::date as day
      from   generate_series(v_month_start, v_month_end - interval '1 day', '1 day') d
    ),
    joined as (
      select
        ad.day,
        coalesce(d.cash_in,  0::numeric) as cash_in,
        coalesce(d.cash_out, 0::numeric) as cash_out,
        coalesce(d.non_ops_delta, 0::numeric) as non_ops_delta
      from   all_days ad
      left   join daily_ops d on d.day = ad.day
    ),
    running as (
      select
        j.day,
        j.cash_in,
        j.cash_out,
        j.non_ops_delta,
        (select total from pre_bal) +
          coalesce(
            sum(j.cash_in - j.cash_out + j.non_ops_delta) over (
              order by j.day
              rows between unbounded preceding and 1 preceding
            ),
            0
          ) as opening
      from joined j
    )
    select
      r.day,
      round(r.opening,                                    2)::numeric(14,2) as opening,
      round(r.cash_in,                                    2)::numeric(14,2) as cash_in,
      round(r.cash_out,                                   2)::numeric(14,2) as cash_out,
      round(r.opening + r.cash_in - r.cash_out + r.non_ops_delta, 2)::numeric(14,2) as closing
    from running r
    order by r.day;
  else
    return query
    with daily_tx as (
      select
        (t.created_at at time zone 'Asia/Jakarta')::date as day,
        coalesce(sum(t.total), 0) as cash_in,
        coalesce(
          sum(
            (select sum((ti.unit_price - ti.unit_cost) * ti.qty)
             from transaction_items ti
             where ti.transaction_id = t.id)
          ), 0
        ) as profit
      from transactions t
      where t.status = 'confirmed'
        and t.segment = 'konter'
        and t.created_at >= v_month_start_tz
        and t.created_at < v_month_end_tz
        and t.branch_id = v_branch
      group by 1
    ),
    daily_expense as (
      select
        (s.started_at at time zone 'Asia/Jakarta')::date as day,
        coalesce(sum(s.expense_konter), 0) as cash_out
      from shifts s
      where s.status = 'closed'
        and s.branch_id = v_branch
        and s.started_at >= v_month_start_tz
        and s.started_at < v_month_end_tz
      group by 1
    ),
    all_days as (
      select d::date as day
      from generate_series(v_month_start, v_month_end - interval '1 day', '1 day') d
    )
    select
      ad.day,
      coalesce(dt.profit, 0::numeric)::numeric(14,2) as opening,
      coalesce(dt.cash_in, 0::numeric)::numeric(14,2) as cash_in,
      coalesce(de.cash_out, 0::numeric)::numeric(14,2) as cash_out,
      0::numeric(14,2) as closing
    from all_days ad
    left join daily_tx dt on dt.day = ad.day
    left join daily_expense de on de.day = ad.day
    order by ad.day;
  end if;
end;
$$;

grant execute on function public.cash_book_monthly(int, int, text, uuid) to authenticated;
