alter table public.shifts
  add column if not exists expense_konter numeric(14,2) not null default 0,
  add column if not exists expense_warung numeric(14,2) not null default 0;

drop function if exists public.close_shift(uuid, numeric);
drop function if exists public.close_shift(uuid, numeric, numeric);

create or replace function public.close_shift(
  p_shift_id            uuid,
  p_closing_cash        numeric,
  p_closing_cash_warung numeric default 0,
  p_expense_konter      numeric default 0,
  p_expense_warung      numeric default 0
)
returns public.shifts
language plpgsql security definer set search_path = public
as $$
declare
  v_shift       shifts%rowtype;
  v_cash_konter numeric;
  v_cash_warung numeric;
begin
  select * into v_shift from shifts where id = p_shift_id for update;
  if not found then raise exception 'Shift tidak ditemukan'; end if;
  if v_shift.staff_id <> auth.uid() and not public.is_admin() then
    raise exception 'Bukan shift Anda';
  end if;
  if v_shift.status = 'closed' then raise exception 'Shift sudah ditutup'; end if;

  select coalesce(sum(total), 0) into v_cash_konter from transactions
    where shift_id = p_shift_id and status = 'confirmed' and payment_method = 'cash' and segment = 'konter';
  select coalesce(sum(total), 0) into v_cash_warung from transactions
    where shift_id = p_shift_id and status = 'confirmed' and payment_method = 'cash' and segment = 'warung';

  update shifts set
    status               = 'closed',
    ended_at             = now(),
    closing_cash         = p_closing_cash,
    closing_cash_warung  = p_closing_cash_warung,
    expense_konter       = coalesce(p_expense_konter, 0),
    expense_warung       = coalesce(p_expense_warung, 0),
    expected_cash        = opening_cash        + v_cash_konter - coalesce(p_expense_konter, 0),
    expected_cash_warung = opening_cash_warung + v_cash_warung - coalesce(p_expense_warung, 0),
    cash_variance        = p_closing_cash        - (opening_cash        + v_cash_konter - coalesce(p_expense_konter, 0)),
    cash_variance_warung = p_closing_cash_warung - (opening_cash_warung + v_cash_warung - coalesce(p_expense_warung, 0))
  where id = p_shift_id
  returning * into v_shift;

  return v_shift;
end;
$$;

grant execute on function public.close_shift(uuid, numeric, numeric, numeric, numeric) to authenticated;
