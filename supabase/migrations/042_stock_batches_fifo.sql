-- 042: Stok berbasis batch kulakan + HPP FIFO untuk produk fisik
-- - stock_batches: tiap kulakan = 1 batch dengan modal (unit_cost) sendiri + sisa stok
-- - stock_batch_consumptions: catat batch terpakai per item transaksi (untuk void)
-- - FIFO disisipkan di trigger penjualan inti (_apply_item_stock / _reverse_item_stock)
-- - Nilai "Stok Voucher" di Keuangan kini dihitung dari batch (Σ sisa×modal), cakupan SEMUA produk fisik
-- Cakupan: produk type='physical'. Produk lama tanpa batch tetap berperilaku seperti semula.

-- ──────────────────────────────────────────────────────────────────────────
-- 1. Tabel
-- ──────────────────────────────────────────────────────────────────────────
create table if not exists public.stock_batches (
  id            uuid primary key default gen_random_uuid(),
  branch_id     uuid not null references public.branches(id),
  product_id    uuid not null references public.products(id) on delete cascade,
  qty_received  numeric(14,2) not null check (qty_received > 0),
  qty_remaining numeric(14,2) not null check (qty_remaining >= 0),
  unit_cost     numeric(14,2) not null check (unit_cost >= 0),
  note          text,
  created_by    uuid,
  created_at    timestamptz not null default now()
);
create index if not exists idx_stock_batches_fifo on public.stock_batches (product_id, created_at);
create index if not exists idx_stock_batches_branch on public.stock_batches (branch_id);

create table if not exists public.stock_batch_consumptions (
  id                  uuid primary key default gen_random_uuid(),
  transaction_item_id uuid not null references public.transaction_items(id) on delete cascade,
  batch_id            uuid not null references public.stock_batches(id),
  qty                 numeric(14,2) not null,
  unit_cost           numeric(14,2) not null,
  created_at          timestamptz not null default now()
);
create index if not exists idx_sbc_item on public.stock_batch_consumptions (transaction_item_id);

alter table public.stock_batches enable row level security;
alter table public.stock_batch_consumptions enable row level security;

drop policy if exists stock_batches_select on public.stock_batches;
create policy stock_batches_select on public.stock_batches for select
  using (public.is_super_admin() or public.is_owner() or branch_id = public.current_branch());

drop policy if exists sbc_select on public.stock_batch_consumptions;
create policy sbc_select on public.stock_batch_consumptions for select
  using (exists (
    select 1 from public.stock_batches b
    where b.id = stock_batch_consumptions.batch_id
      and (public.is_super_admin() or public.is_owner() or b.branch_id = public.current_branch())
  ));

grant select on public.stock_batches to authenticated;
grant select on public.stock_batch_consumptions to authenticated;

-- ──────────────────────────────────────────────────────────────────────────
-- 2. Helper: sinkron stock_qty & cost produk dari batch
-- ──────────────────────────────────────────────────────────────────────────
create or replace function public._sync_product_stock(p_product_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_front_cost numeric(14,2);
begin
  if not exists (select 1 from stock_batches where product_id = p_product_id) then
    return; -- produk tanpa batch: jangan utak-atik stock_qty manual
  end if;

  select unit_cost into v_front_cost
  from stock_batches
  where product_id = p_product_id and qty_remaining > 0
  order by created_at asc, id asc
  limit 1;

  update products
    set stock_qty = (select coalesce(sum(qty_remaining), 0) from stock_batches where product_id = p_product_id),
        cost      = coalesce(v_front_cost, cost)
    where id = p_product_id;
end;
$$;

-- ──────────────────────────────────────────────────────────────────────────
-- 3. Helper: pastikan ada "batch awal" untuk stok lama saat batch pertama dibuat
-- ──────────────────────────────────────────────────────────────────────────
create or replace function public._ensure_opening_batch(p_product_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_product products%rowtype;
begin
  select * into v_product from products where id = p_product_id;
  if not found then return; end if;

  if v_product.type = 'physical'
     and coalesce(v_product.stock_qty, 0) > 0
     and not exists (select 1 from stock_batches where product_id = p_product_id) then
    insert into stock_batches (branch_id, product_id, qty_received, qty_remaining, unit_cost, note, created_by, created_at)
    values (v_product.branch_id, p_product_id, v_product.stock_qty, v_product.stock_qty,
            coalesce(v_product.cost, 0), 'Stok awal (migrasi)', auth.uid(), now() - interval '1 second');
  end if;
end;
$$;

-- ──────────────────────────────────────────────────────────────────────────
-- 4. Helper: konsumsi stok FIFO saat jual (set unit_cost item = HPP FIFO tertimbang)
-- ──────────────────────────────────────────────────────────────────────────
create or replace function public._consume_stock_fifo(p_item_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_item       transaction_items%rowtype;
  v_product    products%rowtype;
  v_need       numeric(14,2);
  v_take       numeric(14,2);
  v_total_cost numeric(14,2) := 0;
  v_consumed   numeric(14,2) := 0;
  b            stock_batches%rowtype;
begin
  select * into v_item from transaction_items where id = p_item_id;
  if not found then return; end if;
  select * into v_product from products where id = v_item.product_id;
  if not found or v_product.type <> 'physical' or v_product.stock_qty is null then return; end if;

  if not exists (select 1 from stock_batches where product_id = v_product.id) then
    -- Tanpa batch: perilaku lama
    update products set stock_qty = stock_qty - v_item.qty where id = v_product.id;
    return;
  end if;

  v_need := v_item.qty;
  for b in
    select * from stock_batches
    where product_id = v_product.id and qty_remaining > 0
    order by created_at asc, id asc
    for update
  loop
    exit when v_need <= 0;
    v_take := least(b.qty_remaining, v_need);
    update stock_batches set qty_remaining = qty_remaining - v_take where id = b.id;
    insert into stock_batch_consumptions (transaction_item_id, batch_id, qty, unit_cost)
      values (p_item_id, b.id, v_take, b.unit_cost);
    v_total_cost := v_total_cost + v_take * b.unit_cost;
    v_consumed   := v_consumed + v_take;
    v_need       := v_need - v_take;
  end loop;

  -- Oversell: sisa pakai modal produk (fallback) supaya tidak memblok kasir
  if v_need > 0 then
    v_total_cost := v_total_cost + v_need * coalesce(v_product.cost, 0);
    v_consumed   := v_consumed + v_need;
  end if;

  if v_consumed > 0 then
    update transaction_items set unit_cost = round(v_total_cost / v_consumed, 2) where id = p_item_id;
  end if;

  perform public._sync_product_stock(v_product.id);
end;
$$;

-- ──────────────────────────────────────────────────────────────────────────
-- 5. Helper: kembalikan stok FIFO saat void/batal
-- ──────────────────────────────────────────────────────────────────────────
create or replace function public._restore_stock_fifo(p_item_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_item    transaction_items%rowtype;
  v_product products%rowtype;
  c         stock_batch_consumptions%rowtype;
begin
  select * into v_item from transaction_items where id = p_item_id;
  if not found then return; end if;
  select * into v_product from products where id = v_item.product_id;
  if not found or v_product.type <> 'physical' or v_product.stock_qty is null then return; end if;

  if exists (select 1 from stock_batch_consumptions where transaction_item_id = p_item_id) then
    for c in select * from stock_batch_consumptions where transaction_item_id = p_item_id loop
      update stock_batches set qty_remaining = qty_remaining + c.qty where id = c.batch_id;
    end loop;
    delete from stock_batch_consumptions where transaction_item_id = p_item_id;
    perform public._sync_product_stock(v_product.id);
  else
    -- Tanpa catatan batch (data lama): perilaku lama
    update products set stock_qty = stock_qty + v_item.qty where id = v_product.id;
  end if;
end;
$$;

-- ──────────────────────────────────────────────────────────────────────────
-- 6. RPC: catat batch kulakan baru
-- ──────────────────────────────────────────────────────────────────────────
create or replace function public.add_stock_batch(
  p_product_id uuid,
  p_qty        numeric,
  p_unit_cost  numeric,
  p_note       text default null
)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_product products%rowtype;
  v_batch_id uuid;
begin
  select * into v_product from products where id = p_product_id;
  if not found then raise exception 'Produk tidak ditemukan'; end if;
  if v_product.type <> 'physical' then raise exception 'Batch hanya untuk produk fisik'; end if;
  if not (public.is_super_admin() or v_product.branch_id = public.current_branch()) then
    raise exception 'Produk di luar cabang Anda';
  end if;
  if not exists (select 1 from profiles where id = auth.uid() and role in ('admin','staff') and is_active) then
    raise exception 'Akses ditolak';
  end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Jumlah tidak valid'; end if;
  if p_unit_cost is null or p_unit_cost < 0 then raise exception 'Modal tidak valid'; end if;

  perform public._ensure_opening_batch(p_product_id);

  insert into stock_batches (branch_id, product_id, qty_received, qty_remaining, unit_cost, note, created_by)
    values (v_product.branch_id, p_product_id, p_qty, p_qty, p_unit_cost, nullif(btrim(p_note), ''), auth.uid())
    returning id into v_batch_id;

  perform public._sync_product_stock(p_product_id);
  return v_batch_id;
end;
$$;

grant execute on function public.add_stock_batch(uuid, numeric, numeric, text) to authenticated;

-- ──────────────────────────────────────────────────────────────────────────
-- 7. Patch trigger penjualan inti: sisipkan FIFO di cabang physical
--    (reproduksi definisi LIVE apa adanya, hanya 1 baris physical yang diganti)
-- ──────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._apply_item_stock(p_item_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    perform public._consume_stock_fifo(v_item.id);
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
$function$;

CREATE OR REPLACE FUNCTION public._reverse_item_stock(p_item_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    perform public._restore_stock_fifo(v_item.id);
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
$function$;

-- ──────────────────────────────────────────────────────────────────────────
-- 8. Patch nilai "Stok Voucher" → berbasis batch, cakupan SEMUA produk fisik
--    (reproduksi LIVE apa adanya, hanya subquery voucher yang diganti)
-- ──────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.treasury_overview(p_branch_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(segment text, kind text, label text, balance numeric, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  -- voucher: nilai stok (berbasis batch FIFO; fallback stock_qty×cost untuk produk tanpa batch)
  return query
  select
    'konter'::text,
    'voucher'::text,
    'Stok Voucher'::text,
    coalesce((
      select sum(
        case when exists (select 1 from public.stock_batches b where b.product_id = p.id)
          then (select coalesce(sum(b.qty_remaining * b.unit_cost), 0) from public.stock_batches b where b.product_id = p.id)
          else coalesce(p.stock_qty, 0) * coalesce(p.cost, 0)
        end)
      from public.products p
      where p.type = 'physical'
        and p.is_active
        and (v_bid is null or p.branch_id = v_bid)
    ), 0)::numeric,
    now();
end; $function$;

CREATE OR REPLACE FUNCTION public.konter_capital_overview(p_branch_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(modal_awal numeric, modal_awal_date timestamp with time zone, aset_dompet numeric, laba_konter numeric, total_injeksi numeric, total_prive numeric, aset_voucher numeric, aset_tunai numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      select sum(
        case when exists (select 1 from stock_batches b where b.product_id = p.id)
          then (select coalesce(sum(b.qty_remaining * b.unit_cost), 0) from stock_batches b where b.product_id = p.id)
          else coalesce(p.stock_qty, 0) * coalesce(p.cost, 0)
        end)
      from products p
      where p.type = 'physical'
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
end; $function$;
