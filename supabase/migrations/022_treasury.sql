-- ============================================================
-- 022_treasury.sql
-- Treasury multi-kantong: cash_accounts + cash_mutations
-- Belanja dibayar dari BRANKAS (koreksi user 2026-06-18)
-- ============================================================

-- 1.1 Tabel cash_accounts
create table public.cash_accounts (
  id         uuid primary key default gen_random_uuid(),
  branch_id  uuid not null references public.branches (id) on delete cascade,
  segment    text not null check (segment in ('warung','konter')),
  kind       text not null check (kind in ('laci','brankas','qris')),
  balance    numeric(14,2) not null default 0,
  is_active  boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (branch_id, segment, kind)
);
alter table public.cash_accounts enable row level security;
create policy cash_acc_sel on public.cash_accounts for select
  using (public.is_super_admin() or public.is_owner() or branch_id = public.current_branch());

-- 1.2 Tabel cash_mutations
create table public.cash_mutations (
  id            uuid primary key default gen_random_uuid(),
  account_id    uuid not null references public.cash_accounts (id) on delete cascade,
  branch_id     uuid not null references public.branches (id) on delete cascade,
  type          text not null,
  amount        numeric(14,2) not null,
  balance_after numeric(14,2) not null,
  counter_kind  text,
  ref_shift_id  uuid references public.shifts (id) on delete set null,
  note          text,
  created_by    uuid references public.profiles (id),
  created_at    timestamptz not null default now()
);
create index cash_mut_acc_idx on public.cash_mutations (account_id, created_at desc);
alter table public.cash_mutations enable row level security;
create policy cash_mut_sel on public.cash_mutations for select
  using (public.is_super_admin() or public.is_owner() or branch_id = public.current_branch());

-- 1.3 Seed cabang yang sudah ada + trigger cabang baru
insert into public.cash_accounts (branch_id, segment, kind)
select b.id, x.seg, x.knd
from public.branches b
cross join (values
  ('warung','laci'), ('warung','brankas'), ('warung','qris'),
  ('konter','laci'), ('konter','brankas')
) as x(seg, knd)
on conflict (branch_id, segment, kind) do nothing;

create or replace function public.seed_cash_accounts()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.cash_accounts (branch_id, segment, kind) values
    (new.id, 'warung', 'laci'),
    (new.id, 'warung', 'brankas'),
    (new.id, 'warung', 'qris'),
    (new.id, 'konter', 'laci'),
    (new.id, 'konter', 'brankas')
  on conflict do nothing;
  return new;
end; $$;

create trigger trg_seed_cash_accounts
  after insert on public.branches
  for each row execute function public.seed_cash_accounts();

-- 1.4 Helper internal _cash_move
create or replace function public._cash_move(
  p_branch  uuid,
  p_segment text,
  p_kind    text,
  p_delta   numeric,
  p_type    text,
  p_shift   uuid  default null,
  p_counter text  default null,
  p_note    text  default null
) returns numeric
language plpgsql security definer set search_path = public as $$
declare
  v_acc cash_accounts%rowtype;
  v_new numeric;
begin
  select * into v_acc
  from public.cash_accounts
  where branch_id = p_branch and segment = p_segment and kind = p_kind
  for update;

  if not found then
    insert into public.cash_accounts (branch_id, segment, kind, balance)
      values (p_branch, p_segment, p_kind, 0)
      returning * into v_acc;
    v_acc.balance := 0;
  end if;

  v_new := v_acc.balance + p_delta;
  update public.cash_accounts
    set balance = v_new, updated_at = now()
    where id = v_acc.id;

  insert into public.cash_mutations (
    account_id, branch_id, type, amount, balance_after,
    counter_kind, ref_shift_id, note, created_by
  ) values (
    v_acc.id, p_branch, p_type, p_delta, v_new,
    p_counter, p_shift, p_note, auth.uid()
  );

  return v_new;
end; $$;

-- 1.5a Redefine start_shift — signature TETAP
create or replace function public.start_shift(
  p_opening_cash        numeric,
  p_photo_path          text,
  p_opening_cash_warung numeric default 0
) returns shifts
language plpgsql security definer set search_path = public as $$
declare
  v_shift  shifts%rowtype;
  v_branch uuid;
begin
  select branch_id into v_branch from profiles where id = auth.uid() and is_active;
  if v_branch is null then raise exception 'Akun tidak terhubung ke cabang'; end if;
  if exists (select 1 from shifts where staff_id = auth.uid() and status = 'active') then
    raise exception 'Masih ada shift aktif';
  end if;

  insert into shifts (staff_id, branch_id, opening_cash, opening_cash_warung, attendance_photo_path)
    values (auth.uid(), v_branch, coalesce(p_opening_cash, 0), coalesce(p_opening_cash_warung, 0), p_photo_path)
    returning * into v_shift;

  -- float laci diambil dari brankas
  perform public._cash_move(v_branch, 'konter', 'brankas', -coalesce(p_opening_cash, 0),        'shift_open', v_shift.id);
  perform public._cash_move(v_branch, 'konter', 'laci',    +coalesce(p_opening_cash, 0),        'shift_open', v_shift.id);
  perform public._cash_move(v_branch, 'warung', 'brankas', -coalesce(p_opening_cash_warung, 0), 'shift_open', v_shift.id);
  perform public._cash_move(v_branch, 'warung', 'laci',    +coalesce(p_opening_cash_warung, 0), 'shift_open', v_shift.id);

  return v_shift;
end; $$;

-- 1.5b Redefine close_shift — signature TETAP, belanja dari BRANKAS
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
    expected_cash        = opening_cash        + v_cash_konter - coalesce(p_expense_konter, 0),
    expected_cash_warung = opening_cash_warung + v_cash_warung - coalesce(p_expense_warung, 0),
    cash_variance        = p_closing_cash        - (opening_cash        + v_cash_konter - coalesce(p_expense_konter, 0)),
    cash_variance_warung = p_closing_cash_warung - (opening_cash_warung + v_cash_warung - coalesce(p_expense_warung, 0))
  where id = p_shift_id
  returning * into v_shift;

  -- KONTER: laci kembali ke brankas; expense keluar dari brankas
  perform public._cash_move(v_shift.branch_id, 'konter', 'laci',    -v_shift.opening_cash,  'shift_close', v_shift.id);
  perform public._cash_move(v_shift.branch_id, 'konter', 'brankas', +v_shift.closing_cash,  'shift_close', v_shift.id);
  if coalesce(v_shift.expense_konter, 0) > 0 then
    perform public._cash_move(v_shift.branch_id, 'konter', 'brankas', -v_shift.expense_konter, 'shift_close', v_shift.id);
  end if;

  -- WARUNG: sama
  perform public._cash_move(v_shift.branch_id, 'warung', 'laci',    -v_shift.opening_cash_warung,  'shift_close', v_shift.id);
  perform public._cash_move(v_shift.branch_id, 'warung', 'brankas', +v_shift.closing_cash_warung,  'shift_close', v_shift.id);
  if coalesce(v_shift.expense_warung, 0) > 0 then
    perform public._cash_move(v_shift.branch_id, 'warung', 'brankas', -v_shift.expense_warung, 'shift_close', v_shift.id);
  end if;

  return v_shift;
end; $$;

-- 1.6 Setoran → potong brankas (trigger INSERT only, bukan status update)
create or replace function public._setoran_brankas_move()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public._cash_move(
    new.branch_id, new.segment, 'brankas', -new.amount,
    'setoran', null, null, coalesce(new.note, 'Setoran')
  );
  return new;
end; $$;

create trigger trg_setoran_brankas
  after insert on public.setoran
  for each row execute function public._setoran_brankas_move();

-- 1.7a adjust_cash
create or replace function public.adjust_cash(
  p_branch  uuid,
  p_segment text,
  p_kind    text,
  p_amount  numeric,
  p_mode    text  default 'set',
  p_note    text  default null
) returns numeric
language plpgsql security definer set search_path = public as $$
declare
  v_current numeric;
  v_delta   numeric;
begin
  if not public.is_admin() then raise exception 'Akses ditolak'; end if;
  if not (public.is_super_admin() or p_branch = public.current_branch()) then
    raise exception 'Cabang tidak diizinkan';
  end if;

  select coalesce(balance, 0) into v_current
  from public.cash_accounts
  where branch_id = p_branch and segment = p_segment and kind = p_kind;

  v_delta := case when p_mode = 'set' then p_amount - coalesce(v_current, 0) else p_amount end;

  return public._cash_move(p_branch, p_segment, p_kind, v_delta, 'adjustment', null, null, p_note);
end; $$;
grant execute on function public.adjust_cash(uuid, text, text, numeric, text, text) to authenticated;

-- 1.7b fund_emoney: isi e-money dari brankas konter
create or replace function public.fund_emoney(
  p_source_id uuid,
  p_amount    numeric,
  p_note      text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_branch uuid;
begin
  if not public.is_admin() then raise exception 'Akses ditolak'; end if;

  select branch_id into v_branch
  from public.deposit_sources where id = p_source_id and is_active;
  if v_branch is null then raise exception 'Sumber deposit tidak ditemukan atau tidak aktif'; end if;

  if not (public.is_super_admin() or v_branch = public.current_branch()) then
    raise exception 'Cabang tidak diizinkan';
  end if;

  perform public._cash_move(v_branch, 'konter', 'brankas', -p_amount, 'isi_emoney', null,
    'emoney:' || p_source_id::text, p_note);

  perform public.adjust_deposit(p_source_id, p_amount,
    'topup'::public.deposit_mutation_type,
    coalesce(p_note, 'Isi dari brankas konter'));
end; $$;
grant execute on function public.fund_emoney(uuid, numeric, text) to authenticated;

-- 1.7c record_transfer
create or replace function public.record_transfer(
  p_branch uuid,
  p_from   text,
  p_to     text,
  p_amount numeric,
  p_note   text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_from_parts text[];
  v_to_parts   text[];
begin
  if not public.is_admin() then raise exception 'Akses ditolak'; end if;
  if not (public.is_super_admin() or p_branch = public.current_branch()) then
    raise exception 'Cabang tidak diizinkan';
  end if;

  v_from_parts := string_to_array(p_from, ':');
  v_to_parts   := string_to_array(p_to, ':');

  if array_length(v_from_parts, 1) <> 3 or v_from_parts[1] <> 'cash' then
    raise exception 'Format p_from harus cash:segment:kind';
  end if;
  if array_length(v_to_parts, 1) <> 3 or v_to_parts[1] <> 'cash' then
    raise exception 'Format p_to harus cash:segment:kind';
  end if;

  perform public._cash_move(p_branch, v_from_parts[2], v_from_parts[3], -p_amount,
    'transfer', null, p_to, p_note);
  perform public._cash_move(p_branch, v_to_parts[2], v_to_parts[3], +p_amount,
    'transfer', null, p_from, p_note);
end; $$;
grant execute on function public.record_transfer(uuid, text, text, numeric, text) to authenticated;

-- 1.7d adjust_qris
create or replace function public.adjust_qris(
  p_branch uuid,
  p_amount numeric,
  p_type   text,
  p_note   text default null
) returns numeric
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Akses ditolak'; end if;
  if not (public.is_super_admin() or p_branch = public.current_branch()) then
    raise exception 'Cabang tidak diizinkan';
  end if;
  if p_type not in ('qris_in', 'qris_out') then
    raise exception 'type harus qris_in atau qris_out';
  end if;

  return public._cash_move(
    p_branch, 'warung', 'qris',
    case when p_type = 'qris_in' then +p_amount else -p_amount end,
    p_type, null, null, p_note
  );
end; $$;
grant execute on function public.adjust_qris(uuid, numeric, text, text) to authenticated;

-- 1.8 treasury_overview
create or replace function public.treasury_overview(
  p_branch_id uuid default null
) returns table (
  segment    text,
  kind       text,
  label      text,
  balance    numeric,
  updated_at timestamptz
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_bid uuid;
begin
  if not (public.is_admin() or public.is_owner()) then raise exception 'Akses ditolak'; end if;

  v_bid := p_branch_id;
  if v_bid is null and not (public.is_super_admin() or public.is_owner()) then
    v_bid := public.current_branch();
  end if;

  -- 5 kantong kas dari cash_accounts
  return query
  select
    ca.segment,
    ca.kind,
    case
      when ca.segment = 'warung' and ca.kind = 'laci'    then 'Laci Kasir Warung'
      when ca.segment = 'warung' and ca.kind = 'brankas' then 'Brankas Warung'
      when ca.segment = 'warung' and ca.kind = 'qris'    then 'QRIS Warung'
      when ca.segment = 'konter' and ca.kind = 'laci'    then 'Laci Kas Konter'
      when ca.segment = 'konter' and ca.kind = 'brankas' then 'Brankas Konter'
      else ca.segment || ':' || ca.kind
    end as label,
    ca.balance,
    ca.updated_at
  from public.cash_accounts ca
  where ca.is_active
    and (v_bid is null or ca.branch_id = v_bid)
  order by ca.segment desc, ca.kind;

  -- e-money aggregat dari deposit_sources
  return query
  select
    'konter'::text,
    'emoney'::text,
    'E-Money & Bank'::text,
    coalesce((
      select sum(ds.balance)
      from public.deposit_sources ds
      where ds.is_active and (v_bid is null or ds.branch_id = v_bid)
    ), 0)::numeric,
    now();

  -- voucher: nilai stok voucher
  return query
  select
    'konter'::text,
    'voucher'::text,
    'Stok Voucher'::text,
    coalesce((
      select sum(p.stock_qty * coalesce(p.cost, 0))
      from public.products p
      where lower(coalesce(p.category, '')) = 'voucher'
        and p.is_active
        and (v_bid is null or p.branch_id = v_bid)
    ), 0)::numeric,
    now();
end; $$;
grant execute on function public.treasury_overview(uuid) to authenticated;

-- 1.9 Perluas konter_capital_overview (drop dulu karena return type berubah)
drop function if exists public.konter_capital_overview(uuid);

create or replace function public.konter_capital_overview(
  p_branch_id uuid default null
) returns table (
  modal_awal      numeric,
  modal_awal_date timestamptz,
  aset_dompet     numeric,
  laba_konter     numeric,
  total_injeksi   numeric,
  total_prive     numeric,
  aset_voucher    numeric,
  aset_tunai      numeric
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_bid      uuid;
  v_base_at  timestamptz;
  v_base_amt numeric;
begin
  if not (public.is_admin() or public.is_owner()) then raise exception 'Akses ditolak'; end if;
  v_bid := p_branch_id;
  if v_bid is null and not (public.is_super_admin() or public.is_owner()) then
    v_bid := public.current_branch();
  end if;

  select cm.amount, cm.occurred_at into v_base_amt, v_base_at
  from capital_movements cm
  where cm.kind = 'baseline' and (v_bid is null or cm.branch_id = v_bid)
  order by cm.occurred_at desc limit 1;

  return query
  select
    coalesce(v_base_amt, 0),
    v_base_at,
    coalesce((
      select sum(d.balance) from deposit_sources d
      where d.is_active and (v_bid is null or d.branch_id = v_bid)
    ), 0),
    coalesce((
      select sum((ti.unit_price - ti.unit_cost) * ti.qty)
      from transaction_items ti
      join transactions t on t.id = ti.transaction_id
      where t.status = 'confirmed' and t.segment = 'konter'
        and (v_base_at is null or t.created_at >= v_base_at)
        and (v_bid is null or t.branch_id = v_bid)
    ), 0),
    coalesce((
      select sum(cm.amount) from capital_movements cm
      where cm.kind = 'injeksi' and (v_bid is null or cm.branch_id = v_bid)
        and (v_base_at is null or cm.occurred_at >= v_base_at)
    ), 0),
    coalesce((
      select sum(s.amount) from setoran s
      where s.segment = 'konter'
        and (v_bid is null or s.branch_id = v_bid)
        and (v_base_at is null or s.occurred_at >= v_base_at)
    ), 0),
    coalesce((
      select sum(p.stock_qty * coalesce(p.cost, 0))
      from products p
      where lower(coalesce(p.category, '')) = 'voucher'
        and p.is_active
        and (v_bid is null or p.branch_id = v_bid)
    ), 0),
    coalesce((
      select sum(ca.balance)
      from cash_accounts ca
      where ca.segment = 'konter'
        and ca.kind in ('laci', 'brankas')
        and ca.is_active
        and (v_bid is null or ca.branch_id = v_bid)
    ), 0);
end; $$;
grant execute on function public.konter_capital_overview(uuid) to authenticated;
