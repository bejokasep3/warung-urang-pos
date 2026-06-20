-- Produk "nominal bebas" (top up / tarik tunai / transfer):
-- staff mengisi nominal transaksi, biaya admin (laba) dihitung otomatis
-- dari aturan range per produk (fee_tiers).

create type public.pricing_mode as enum ('fixed', 'open_amount');

alter table public.products
  add column pricing_mode public.pricing_mode not null default 'fixed';

create table public.fee_tiers (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  min_amount numeric(14,2) not null default 0,
  -- null = tanpa batas atas
  max_amount numeric(14,2),
  fee numeric(14,2) not null default 0,
  created_at timestamptz not null default now()
);

create index fee_tiers_product_idx on public.fee_tiers (product_id, min_amount desc);

alter table public.fee_tiers enable row level security;
create policy "fee_tiers_select" on public.fee_tiers
  for select to authenticated using (true);
create policy "fee_tiers_admin_write" on public.fee_tiers
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

create or replace function public.calc_fee(p_product_id uuid, p_amount numeric)
returns numeric
language sql stable security definer set search_path = public
as $$
  select coalesce((
    select fee from fee_tiers
    where product_id = p_product_id
      and p_amount >= min_amount
      and (max_amount is null or p_amount <= max_amount)
    order by min_amount desc
    limit 1
  ), 0);
$$;
grant execute on function public.calc_fee(uuid, numeric) to authenticated, service_role;

-- create_sale: signature baru (p_amount untuk produk nominal bebas)
drop function if exists public.create_sale(uuid, numeric, public.payment_method, numeric, text);

create function public.create_sale(
  p_product_id uuid,
  p_qty numeric,
  p_payment public.payment_method,
  p_price numeric default null,
  p_note text default null,
  p_amount numeric default null
)
returns public.transactions
language plpgsql security definer set search_path = public
as $$
declare
  v_shift shifts%rowtype;
  v_product products%rowtype;
  v_tx transactions%rowtype;
  v_price numeric;
  v_fee numeric;
  v_total numeric;
begin
  select * into v_shift from shifts
    where staff_id = auth.uid() and status = 'active';
  if not found then
    raise exception 'Tidak ada shift aktif';
  end if;

  select * into v_product from products where id = p_product_id and is_active;
  if not found then
    raise exception 'Produk tidak ditemukan';
  end if;

  if v_product.pricing_mode = 'open_amount' then
    if p_amount is null or p_amount <= 0 then
      raise exception 'Nominal wajib diisi';
    end if;
    v_fee := public.calc_fee(v_product.id, p_amount);
    v_total := p_amount + v_fee;

    insert into transactions (shift_id, staff_id, source, status, total, payment_method, note)
      values (v_shift.id, auth.uid(), 'manual', 'confirmed', v_total, p_payment,
              coalesce(p_note, 'Nominal ' || p_amount::bigint || ' + admin ' || v_fee::bigint))
      returning * into v_tx;

    -- profit = fee; saldo deposit berkurang sebesar nominal (unit_cost)
    insert into transaction_items (transaction_id, product_id, product_name, qty, unit_price, unit_cost)
      values (v_tx.id, v_product.id, v_product.name, 1, v_total, p_amount);

    return v_tx;
  end if;

  if p_qty is null or p_qty <= 0 then
    raise exception 'Qty tidak valid';
  end if;

  v_price := coalesce(p_price, v_product.price);

  insert into transactions (shift_id, staff_id, source, status, total, payment_method, note)
    values (v_shift.id, auth.uid(), 'manual', 'confirmed', v_price * p_qty, p_payment, p_note)
    returning * into v_tx;

  insert into transaction_items (transaction_id, product_id, product_name, qty, unit_price, unit_cost)
    values (v_tx.id, v_product.id, v_product.name, p_qty, v_price, v_product.cost);

  return v_tx;
end;
$$;
grant execute on function public.create_sale(uuid, numeric, public.payment_method, numeric, text, numeric) to authenticated;

-- assign_pending_transaction: dukung produk nominal bebas
-- (uang masuk dianggap sudah termasuk admin: profit = fee, modal = total - fee)
create or replace function public.assign_pending_transaction(
  p_tx_id uuid,
  p_product_id uuid,
  p_qty numeric default 1
)
returns public.transactions
language plpgsql security definer set search_path = public
as $$
declare
  v_tx transactions%rowtype;
  v_product products%rowtype;
  v_fee numeric;
begin
  if not exists (select 1 from profiles where id = auth.uid() and is_active) then
    raise exception 'Akun tidak aktif';
  end if;

  select * into v_tx from transactions where id = p_tx_id for update;
  if not found or v_tx.status <> 'pending_review' then
    raise exception 'Transaksi tidak ditemukan atau bukan pending review';
  end if;

  select * into v_product from products where id = p_product_id and is_active;
  if not found then
    raise exception 'Produk tidak ditemukan';
  end if;

  delete from transaction_items where transaction_id = p_tx_id and not stock_applied;

  if v_product.pricing_mode = 'open_amount' then
    if v_tx.total <= 0 then
      raise exception 'Nominal transaksi tidak diketahui';
    end if;
    v_fee := public.calc_fee(v_product.id, v_tx.total);

    insert into transaction_items (transaction_id, product_id, product_name, qty, unit_price, unit_cost)
      values (p_tx_id, v_product.id, v_product.name, 1, v_tx.total, greatest(v_tx.total - v_fee, 0));

    update transactions set status = 'confirmed' where id = p_tx_id returning * into v_tx;
    return v_tx;
  end if;

  if p_qty is null or p_qty <= 0 then
    raise exception 'Qty tidak valid';
  end if;

  insert into transaction_items (transaction_id, product_id, product_name, qty, unit_price, unit_cost)
    values (p_tx_id, v_product.id, v_product.name, p_qty,
            case when v_tx.total > 0 then v_tx.total / p_qty else v_product.price end,
            v_product.cost);

  update transactions set
    status = 'confirmed',
    total = case when v_tx.total > 0 then v_tx.total else v_product.price * p_qty end
  where id = p_tx_id
  returning * into v_tx;

  return v_tx;
end;
$$;

-- Seed: jadikan produk contoh bertipe nominal bebas + tier sesuai kebutuhan
update public.products set pricing_mode = 'open_amount', price = 0, cost = 0
  where name in ('Transfer DANA', 'Tarik Tunai BRILink');

insert into public.fee_tiers (product_id, min_amount, max_amount, fee)
select p.id, t.min_amount, t.max_amount, t.fee
from public.products p
cross join (values
  (0::numeric, 100000::numeric, 2000::numeric),
  (100001::numeric, 500000::numeric, 3000::numeric),
  (500001::numeric, null::numeric, 5000::numeric)
) as t(min_amount, max_amount, fee)
where p.name in ('Transfer DANA', 'Tarik Tunai BRILink');
