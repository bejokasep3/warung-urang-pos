-- 035_advanced_pos_features.sql
-- Penambahan RPC edit_sale, delete_manual_mutation, admin_update_shift, dan seed DANA QR

-- 1. RPC edit_sale
CREATE OR REPLACE FUNCTION public.edit_sale(
  p_tx_id uuid,
  p_product_id uuid,
  p_qty numeric DEFAULT 1,
  p_payment payment_method DEFAULT 'cash'::payment_method,
  p_price numeric DEFAULT NULL::numeric,
  p_note text DEFAULT NULL::text,
  p_amount numeric DEFAULT NULL::numeric,
  p_source_id uuid DEFAULT NULL::uuid,
  p_option_id uuid DEFAULT NULL::uuid,
  p_customer_ref text DEFAULT NULL::text,
  p_cost numeric DEFAULT NULL::numeric
) RETURNS transactions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  v_tx transactions%rowtype;
  v_item transaction_items%rowtype;
  v_product products%rowtype;
  v_option product_options%rowtype;
  v_price numeric;
  v_cost numeric;
  v_qty numeric;
  v_fee numeric;
  v_total numeric;
  v_name text;
  v_segment text;
begin
  select * into v_tx from transactions where id = p_tx_id for update;
  if not found then raise exception 'Transaksi tidak ditemukan'; end if;
  if v_tx.status <> 'confirmed' then raise exception 'Hanya transaksi terkonfirmasi yang dapat diedit'; end if;
  if v_tx.source <> 'manual' then raise exception 'Hanya transaksi manual staff yang dapat diedit'; end if;

  if not public.is_admin() then
    if not exists (
      select 1 from shifts where id = v_tx.shift_id and staff_id = auth.uid() and status = 'active'
    ) then
      raise exception 'Anda hanya dapat mengedit transaksi pada shift aktif Anda sendiri';
    end if;
  end if;

  -- Reverse stock/wallet balance dari item lama
  for v_item in select * from transaction_items where transaction_id = p_tx_id loop
    perform public._reverse_item_stock(v_item.id);
  end loop;

  -- Hapus item lama
  delete from transaction_items where transaction_id = p_tx_id;

  -- Hitung ulang nominal & fee
  select * into v_product from products where id = p_product_id and is_active and branch_id = v_tx.branch_id;
  if not found then raise exception 'Produk tidak ditemukan'; end if;
  v_segment := case when v_product.type = 'physical' then 'warung' else 'konter' end;

  if v_product.pricing_mode = 'preset' then
    select * into v_option from product_options where id = p_option_id and product_id = v_product.id and is_active;
    if not found then raise exception 'Opsi produk tidak valid'; end if;
    v_qty := coalesce(nullif(p_qty,0),1);
    v_price := v_option.price;
    v_cost := coalesce(nullif(p_cost, 0), v_option.cost);
    v_total := v_price * v_qty;
    v_name := v_product.name || ' ' || v_option.label;
  elsif v_product.pricing_mode = 'open_amount' then
    if p_amount is null or p_amount <= 0 then raise exception 'Nominal wajib diisi'; end if;
    v_qty := 1; v_fee := public.calc_fee(v_product.id, p_amount); v_total := p_amount + v_fee;
    v_price := v_total; 
    v_cost := coalesce(nullif(p_cost, 0), p_amount); 
    v_name := v_product.name;
    if p_note is null then p_note := 'Nominal ' || p_amount::bigint || ' + admin ' || v_fee::bigint; end if;
  else
    v_qty := coalesce(nullif(p_qty,0),1); v_price := coalesce(p_price, v_product.price);
    v_cost := v_product.cost; v_total := v_price * v_qty; v_name := v_product.name;
  end if;

  -- Update transaksi utama
  update transactions set
    total = v_total,
    payment_method = p_payment,
    note = p_note,
    source_id = p_source_id,
    customer_ref = nullif(trim(coalesce(p_customer_ref,'')),''),
    segment = v_segment,
    updated_at = now()
  where id = p_tx_id
  returning * into v_tx;

  -- Insert item baru (otomatis memicu trg_item_inserted -> _apply_item_stock)
  insert into transaction_items (transaction_id, product_id, product_name, qty, unit_price, unit_cost)
    values (v_tx.id, v_product.id, v_name, v_qty, v_price, v_cost);

  return v_tx;
end;
$$;

-- 2. RPC delete_manual_mutation
CREATE OR REPLACE FUNCTION public.delete_manual_mutation(p_mutation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
declare
  v_mutation record;
begin
  if not public.is_admin() then raise exception 'Hanya admin yang dapat menghapus mutasi manual'; end if;

  select * into v_mutation from deposit_mutations where id = p_mutation_id for update;
  if not found then raise exception 'Mutasi tidak ditemukan'; end if;

  if v_mutation.transaction_id is not null then
    raise exception 'Tidak dapat menghapus mutasi yang terhubung dengan transaksi. Gunakan menu Transaksi (Void/Edit) untuk membatalkannya.';
  end if;
  if v_mutation.type not in ('topup', 'adjustment') then
    raise exception 'Hanya mutasi manual (topup/adjustment) yang dapat dihapus';
  end if;

  -- Balikkan saldo dompet
  update deposit_sources set balance = balance - v_mutation.amount where id = v_mutation.source_id;
  delete from deposit_mutations where id = p_mutation_id;
end;
$$;

-- 3. RPC admin_update_shift
CREATE OR REPLACE FUNCTION public.admin_update_shift(
  p_shift_id uuid,
  p_opening_cash numeric,
  p_opening_cash_warung numeric,
  p_closing_cash numeric,
  p_closing_cash_warung numeric,
  p_expense_konter numeric,
  p_expense_warung numeric
) RETURNS shifts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
declare
  v_shift shifts%rowtype;
  v_cash_konter numeric;
  v_cash_warung numeric;
begin
  if not public.is_admin() then raise exception 'Hanya admin yang dapat mengedit data shift'; end if;

  select * into v_shift from shifts where id = p_shift_id for update;
  if not found then raise exception 'Shift tidak ditemukan'; end if;

  select coalesce(sum(total), 0) into v_cash_konter from transactions
    where shift_id = p_shift_id and status = 'confirmed' and payment_method = 'cash' and segment = 'konter';
  select coalesce(sum(total), 0) into v_cash_warung from transactions
    where shift_id = p_shift_id and status = 'confirmed' and payment_method = 'cash' and segment = 'warung';

  update shifts set
    opening_cash         = p_opening_cash,
    opening_cash_warung  = p_opening_cash_warung,
    closing_cash         = p_closing_cash,
    closing_cash_warung  = p_closing_cash_warung,
    expense_konter       = p_expense_konter,
    expense_warung       = p_expense_warung,
    expected_cash        = p_opening_cash        + v_cash_konter - p_expense_konter,
    expected_cash_warung = p_opening_cash_warung + v_cash_warung - p_expense_warung,
    cash_variance        = p_closing_cash        - (p_opening_cash        + v_cash_konter - p_expense_konter),
    cash_variance_warung = p_closing_cash_warung - (p_opening_cash_warung + v_cash_warung - p_expense_warung)
  where id = p_shift_id
  returning * into v_shift;

  return v_shift;
end;
$$;

-- 4. Seed DANA QR untuk semua cabang yang ada
INSERT INTO public.deposit_sources (name, balance, branch_id, is_active)
SELECT 'DANA QR', 0, id, true
FROM public.branches b
WHERE NOT EXISTS (
  SELECT 1 FROM public.deposit_sources ds 
  WHERE ds.name = 'DANA QR' AND ds.branch_id = b.id
);

-- 5. Grant execute permissions to authenticated users
grant execute on function public.edit_sale(uuid, uuid, numeric, payment_method, numeric, text, numeric, uuid, uuid, text, numeric) to authenticated;
grant execute on function public.delete_manual_mutation(uuid) to authenticated;
grant execute on function public.admin_update_shift(uuid, numeric, numeric, numeric, numeric, numeric, numeric) to authenticated;
