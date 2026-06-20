-- 028_realtime_cash_flow.sql
-- 1. Perbaikan _apply_item_stock & _reverse_item_stock untuk menggunakan transactions.source_id dan balance_effect
create or replace function public._apply_item_stock(p_item_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_item transaction_items%rowtype;
  v_product products%rowtype;
  v_tx transactions%rowtype;
  v_source_id uuid;
  v_amount numeric(14,2);
  v_cash_delta numeric(14,2);
begin
  select * into v_item from transaction_items where id = p_item_id for update;
  if not found or v_item.stock_applied or v_item.product_id is null then
    return;
  end if;

  select * into v_product from products where id = v_item.product_id;
  if not found then
    return;
  end if;

  select * into v_tx from transactions where id = v_item.transaction_id;
  if not found then
    return;
  end if;

  -- 1. Apply stock or digital wallet balance
  if v_product.type = 'physical' and v_product.stock_qty is not null then
    update products set stock_qty = stock_qty - v_item.qty where id = v_product.id;
  elsif v_product.type = 'digital' then
    v_source_id := coalesce(v_tx.source_id, v_product.deposit_source_id);
    if v_source_id is not null and (v_item.unit_cost * v_item.qty) <> 0 then
      if coalesce(v_product.balance_effect, 'debit') = 'debit' then
        v_amount := -(v_item.unit_cost * v_item.qty);
        update deposit_sources
          set balance = balance + v_amount
          where id = v_source_id;
        insert into deposit_mutations (source_id, amount, type, transaction_id, note)
          values (v_source_id, v_amount, 'sale', v_item.transaction_id, v_product.name);
      elsif v_product.balance_effect = 'credit' then
        -- Wallet balance increases by unit_price * qty (the total customer transferred)
        v_amount := (v_item.unit_price * v_item.qty);
        update deposit_sources
          set balance = balance + v_amount
          where id = v_source_id;
        insert into deposit_mutations (source_id, amount, type, transaction_id, note)
          values (v_source_id, v_amount, 'topup', v_item.transaction_id, v_product.name);
      end if;
    end if;
  end if;

  -- 2. Apply laci cash balance in real-time
  v_cash_delta := 0;
  if v_tx.payment_method = 'cash' then
    if coalesce(v_product.balance_effect, 'debit') = 'credit' then
      v_cash_delta := -(v_item.unit_cost * v_item.qty);
    else
      v_cash_delta := (v_item.unit_price * v_item.qty);
    end if;
  else
    if coalesce(v_product.balance_effect, 'debit') = 'credit' then
      v_cash_delta := -(v_item.unit_cost * v_item.qty);
    end if;
  end if;

  if v_cash_delta <> 0 and v_tx.shift_id is not null then
    perform public._cash_move(v_tx.branch_id, v_tx.segment, 'laci', v_cash_delta, 'sale', v_tx.shift_id);
  end if;

  update transaction_items set stock_applied = true where id = v_item.id;
end;
$$;

create or replace function public._reverse_item_stock(p_item_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_item transaction_items%rowtype;
  v_product products%rowtype;
  v_tx transactions%rowtype;
  v_source_id uuid;
  v_amount numeric(14,2);
  v_cash_delta numeric(14,2);
begin
  select * into v_item from transaction_items where id = p_item_id for update;
  if not found or not v_item.stock_applied or v_item.product_id is null then
    return;
  end if;

  select * into v_product from products where id = v_item.product_id;
  if not found then
    return;
  end if;

  select * into v_tx from transactions where id = v_item.transaction_id;
  if not found then
    return;
  end if;

  -- 1. Reverse stock or digital wallet balance
  if v_product.type = 'physical' and v_product.stock_qty is not null then
    update products set stock_qty = stock_qty + v_item.qty where id = v_product.id;
  elsif v_product.type = 'digital' then
    v_source_id := coalesce(v_tx.source_id, v_product.deposit_source_id);
    if v_source_id is not null and (v_item.unit_cost * v_item.qty) <> 0 then
      if coalesce(v_product.balance_effect, 'debit') = 'debit' then
        v_amount := (v_item.unit_cost * v_item.qty);
        update deposit_sources
          set balance = balance + v_amount
          where id = v_source_id;
        insert into deposit_mutations (source_id, amount, type, transaction_id, note)
          values (v_source_id, v_amount, 'refund', v_item.transaction_id, v_product.name);
      elsif v_product.balance_effect = 'credit' then
        v_amount := -(v_item.unit_price * v_item.qty);
        update deposit_sources
          set balance = balance + v_amount
          where id = v_source_id;
        insert into deposit_mutations (source_id, amount, type, transaction_id, note)
          values (v_source_id, v_amount, 'refund', v_item.transaction_id, v_product.name);
      end if;
    end if;
  end if;

  -- 2. Reverse laci cash balance in real-time
  v_cash_delta := 0;
  if v_tx.payment_method = 'cash' then
    if coalesce(v_product.balance_effect, 'debit') = 'credit' then
      v_cash_delta := (v_item.unit_cost * v_item.qty);
    else
      v_cash_delta := -(v_item.unit_price * v_item.qty);
    end if;
  else
    if coalesce(v_product.balance_effect, 'debit') = 'credit' then
      v_cash_delta := (v_item.unit_cost * v_item.qty);
    end if;
  end if;

  if v_cash_delta <> 0 and v_tx.shift_id is not null then
    perform public._cash_move(v_tx.branch_id, v_tx.segment, 'laci', v_cash_delta, 'void', v_tx.shift_id);
  end if;

  update transaction_items set stock_applied = false where id = v_item.id;
end;
$$;


-- 2. Redefine close_shift — Belanja tidak mengurangi expected_cash, reset laci ke 0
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

  update shifts set
    status               = 'closed',
    ended_at             = now(),
    closing_cash         = p_closing_cash,
    closing_cash_warung  = p_closing_cash_warung,
    expense_konter       = coalesce(p_expense_konter, 0),
    expense_warung       = coalesce(p_expense_warung, 0),
    expected_cash        = opening_cash        + v_cash_konter,
    expected_cash_warung = opening_cash_warung + v_cash_warung,
    cash_variance        = p_closing_cash        - (opening_cash        + v_cash_konter),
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


-- 3. Redefine cash_book_monthly — Pemasukan = closing_cash - opening_cash, Pengeluaran = belanja (expense)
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
        and  cm.created_at  < v_month_start
      order  by cm.account_id, cm.created_at desc
    ) x
  ),
  -- Agregasi harian
  daily_raw as (
    -- 1. Shifts: operational cash_in (closing - opening) and cash_out (expense)
    select
      (s.started_at at time zone 'Asia/Jakarta')::date as day,
      sum(case 
        when p_segment = 'warung' then coalesce(s.closing_cash_warung, 0) - s.opening_cash_warung
        else coalesce(s.closing_cash, 0) - s.opening_cash
      end) as cash_in,
      sum(case 
        when p_segment = 'warung' then coalesce(s.expense_warung, 0)
        else coalesce(s.expense_konter, 0)
      end) as cash_out,
      0::numeric as non_ops_delta
    from shifts s
    where s.status = 'closed'
      and s.branch_id = v_branch
      and s.started_at >= v_month_start
      and s.started_at < v_month_end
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
      and cm.created_at >= v_month_start
      and cm.created_at < v_month_end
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
end;
$$;
