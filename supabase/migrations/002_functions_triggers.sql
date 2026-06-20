-- POS-KITA: fungsi, trigger stok/saldo, dan RPC

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role = 'admin' and is_active
  );
$$;

-- ── Efek stok/saldo per item ─────────────────────────────────────────────
-- Fisik (stock_qty not null): kurangi stok.
-- Digital (punya deposit_source): kurangi saldo deposit sebesar modal (cost),
-- karena itulah uang yang benar-benar keluar dari saldo agen.

create or replace function public._apply_item_stock(p_item_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_item transaction_items%rowtype;
  v_product products%rowtype;
begin
  select * into v_item from transaction_items where id = p_item_id for update;
  if not found or v_item.stock_applied or v_item.product_id is null then
    return;
  end if;

  select * into v_product from products where id = v_item.product_id;
  if not found then
    return;
  end if;

  if v_product.type = 'physical' and v_product.stock_qty is not null then
    update products set stock_qty = stock_qty - v_item.qty where id = v_product.id;
  elsif v_product.type = 'digital' and v_product.deposit_source_id is not null
        and (v_item.unit_cost * v_item.qty) <> 0 then
    update deposit_sources
      set balance = balance - (v_item.unit_cost * v_item.qty)
      where id = v_product.deposit_source_id;
    insert into deposit_mutations (source_id, amount, type, transaction_id, note)
      values (v_product.deposit_source_id, -(v_item.unit_cost * v_item.qty), 'sale',
              v_item.transaction_id, v_product.name);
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
begin
  select * into v_item from transaction_items where id = p_item_id for update;
  if not found or not v_item.stock_applied or v_item.product_id is null then
    return;
  end if;

  select * into v_product from products where id = v_item.product_id;
  if found then
    if v_product.type = 'physical' and v_product.stock_qty is not null then
      update products set stock_qty = stock_qty + v_item.qty where id = v_product.id;
    elsif v_product.type = 'digital' and v_product.deposit_source_id is not null
          and (v_item.unit_cost * v_item.qty) <> 0 then
      update deposit_sources
        set balance = balance + (v_item.unit_cost * v_item.qty)
        where id = v_product.deposit_source_id;
      insert into deposit_mutations (source_id, amount, type, transaction_id, note)
        values (v_product.deposit_source_id, (v_item.unit_cost * v_item.qty), 'refund',
                v_item.transaction_id, v_product.name);
    end if;
  end if;

  update transaction_items set stock_applied = false where id = v_item.id;
end;
$$;

create or replace function public.trg_item_inserted()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_status tx_status;
begin
  select status into v_status from transactions where id = new.transaction_id;
  if v_status = 'confirmed' then
    perform public._apply_item_stock(new.id);
  end if;
  return new;
end;
$$;

create trigger transaction_items_after_insert
  after insert on public.transaction_items
  for each row execute function public.trg_item_inserted();

create or replace function public.trg_tx_status_changed()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_item record;
begin
  if old.status <> 'confirmed' and new.status = 'confirmed' then
    for v_item in select id from transaction_items where transaction_id = new.id loop
      perform public._apply_item_stock(v_item.id);
    end loop;
  elsif old.status = 'confirmed' and new.status = 'voided' then
    for v_item in select id from transaction_items where transaction_id = new.id loop
      perform public._reverse_item_stock(v_item.id);
    end loop;
  end if;
  return new;
end;
$$;

create trigger transactions_after_status_change
  after update of status on public.transactions
  for each row execute function public.trg_tx_status_changed();

-- ── RPC: mulai shift ─────────────────────────────────────────────────────
create or replace function public.start_shift(p_opening_cash numeric, p_photo_path text)
returns public.shifts
language plpgsql security definer set search_path = public
as $$
declare
  v_shift shifts%rowtype;
begin
  if not exists (select 1 from profiles where id = auth.uid() and is_active) then
    raise exception 'Akun tidak aktif';
  end if;
  if exists (select 1 from shifts where staff_id = auth.uid() and status = 'active') then
    raise exception 'Masih ada shift aktif';
  end if;
  insert into shifts (staff_id, opening_cash, attendance_photo_path)
    values (auth.uid(), coalesce(p_opening_cash, 0), p_photo_path)
    returning * into v_shift;
  return v_shift;
end;
$$;

-- ── RPC: tutup shift (hitung expected cash & selisih) ────────────────────
create or replace function public.close_shift(p_shift_id uuid, p_closing_cash numeric)
returns public.shifts
language plpgsql security definer set search_path = public
as $$
declare
  v_shift shifts%rowtype;
  v_cash_sales numeric;
begin
  select * into v_shift from shifts where id = p_shift_id for update;
  if not found then
    raise exception 'Shift tidak ditemukan';
  end if;
  if v_shift.staff_id <> auth.uid() and not public.is_admin() then
    raise exception 'Bukan shift Anda';
  end if;
  if v_shift.status = 'closed' then
    raise exception 'Shift sudah ditutup';
  end if;

  select coalesce(sum(total), 0) into v_cash_sales
  from transactions
  where shift_id = p_shift_id and status = 'confirmed' and payment_method = 'cash';

  update shifts set
    status = 'closed',
    ended_at = now(),
    closing_cash = p_closing_cash,
    expected_cash = opening_cash + v_cash_sales,
    cash_variance = p_closing_cash - (opening_cash + v_cash_sales)
  where id = p_shift_id
  returning * into v_shift;

  return v_shift;
end;
$$;

-- ── RPC: catat penjualan cepat (POS tanpa cart) ──────────────────────────
create or replace function public.create_sale(
  p_product_id uuid,
  p_qty numeric,
  p_payment public.payment_method,
  p_price numeric default null,
  p_note text default null
)
returns public.transactions
language plpgsql security definer set search_path = public
as $$
declare
  v_shift shifts%rowtype;
  v_product products%rowtype;
  v_tx transactions%rowtype;
  v_price numeric;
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

-- ── RPC: void transaksi ──────────────────────────────────────────────────
create or replace function public.void_transaction(p_tx_id uuid)
returns public.transactions
language plpgsql security definer set search_path = public
as $$
declare
  v_tx transactions%rowtype;
begin
  select * into v_tx from transactions where id = p_tx_id for update;
  if not found then
    raise exception 'Transaksi tidak ditemukan';
  end if;
  if not public.is_admin() then
    if v_tx.staff_id <> auth.uid() then
      raise exception 'Bukan transaksi Anda';
    end if;
    if not exists (select 1 from shifts where id = v_tx.shift_id and status = 'active') then
      raise exception 'Shift sudah ditutup, hubungi admin untuk void';
    end if;
  end if;
  if v_tx.status = 'voided' then
    raise exception 'Transaksi sudah di-void';
  end if;

  update transactions set status = 'voided' where id = p_tx_id returning * into v_tx;
  return v_tx;
end;
$$;

-- ── RPC: kategorikan transaksi webhook yang belum dikenal ────────────────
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
  if p_qty is null or p_qty <= 0 then
    raise exception 'Qty tidak valid';
  end if;

  delete from transaction_items where transaction_id = p_tx_id and not stock_applied;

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

-- ── RPC: top-up / penyesuaian saldo deposit (admin) ──────────────────────
create or replace function public.adjust_deposit(
  p_source_id uuid,
  p_amount numeric,
  p_type public.deposit_mutation_type,
  p_note text default null
)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Hanya admin';
  end if;
  if p_type not in ('topup', 'adjustment') then
    raise exception 'Tipe mutasi tidak valid';
  end if;
  update deposit_sources set balance = balance + p_amount where id = p_source_id;
  insert into deposit_mutations (source_id, amount, type, note)
    values (p_source_id, p_amount, p_type, p_note);
end;
$$;

-- ── Laporan: deret pendapatan harian (dipakai grafik dashboard) ──────────
create or replace function public.revenue_series(p_from timestamptz, p_to timestamptz)
returns table (day date, revenue numeric, net_profit numeric, tx_count bigint)
language sql stable security invoker set search_path = public
as $$
  select
    (t.created_at at time zone 'Asia/Jakarta')::date as day,
    coalesce(sum(t.total), 0) as revenue,
    coalesce(sum(p.profit), 0) as net_profit,
    count(t.id) as tx_count
  from transactions t
  left join (
    select transaction_id, sum((unit_price - unit_cost) * qty) as profit
    from transaction_items
    group by transaction_id
  ) p on p.transaction_id = t.id
  where t.status = 'confirmed' and t.created_at >= p_from and t.created_at < p_to
  group by 1
  order by 1;
$$;

-- ── Laporan: ranking shift / leaderboard staff ───────────────────────────
create or replace function public.shift_leaderboard(p_from timestamptz, p_to timestamptz)
returns table (
  staff_id uuid,
  display_name text,
  shift_count bigint,
  total_sales numeric,
  total_tx bigint,
  total_minutes numeric
)
language sql stable security invoker set search_path = public
as $$
  -- Statistik dihitung per shift dulu agar join transaksi tidak
  -- menggandakan durasi (1 baris per transaksi).
  with shift_stats as (
    select
      s.staff_id,
      s.id,
      extract(epoch from (coalesce(s.ended_at, now()) - s.started_at)) / 60 as minutes,
      coalesce(tx.sales, 0) as sales,
      coalesce(tx.cnt, 0) as cnt
    from shifts s
    left join (
      select shift_id, sum(total) as sales, count(*) as cnt
      from transactions
      where status = 'confirmed'
      group by shift_id
    ) tx on tx.shift_id = s.id
    where s.started_at >= p_from and s.started_at < p_to
  )
  select
    pr.id as staff_id,
    pr.display_name,
    count(ss.id) as shift_count,
    coalesce(sum(ss.sales), 0) as total_sales,
    coalesce(sum(ss.cnt), 0)::bigint as total_tx,
    coalesce(sum(ss.minutes), 0) as total_minutes
  from shift_stats ss
  join profiles pr on pr.id = ss.staff_id
  group by pr.id, pr.display_name
  order by total_sales desc;
$$;
