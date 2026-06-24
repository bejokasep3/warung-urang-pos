-- 036_fix_voucher_segment.sql

-- 1. Redefine create_sale with voucher classification logic
CREATE OR REPLACE FUNCTION public.create_sale(
  p_product_id uuid, p_qty numeric DEFAULT 1, p_payment payment_method DEFAULT 'cash'::payment_method, p_price numeric DEFAULT NULL::numeric, p_note text DEFAULT NULL::text, p_amount numeric DEFAULT NULL::numeric, p_source_id uuid DEFAULT NULL::uuid, p_option_id uuid DEFAULT NULL::uuid, p_customer_ref text DEFAULT NULL::text, p_cost numeric DEFAULT NULL::numeric
) RETURNS transactions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_shift shifts%rowtype; v_product products%rowtype; v_option product_options%rowtype;
  v_tx transactions%rowtype; v_price numeric; v_cost numeric; v_qty numeric;
  v_fee numeric; v_total numeric; v_name text; v_segment text;
begin
  select * into v_shift from shifts where staff_id = auth.uid() and status = 'active';
  if not found then raise exception 'Tidak ada shift aktif'; end if;

  select * into v_product from products where id = p_product_id and is_active and branch_id = v_shift.branch_id;
  if not found then raise exception 'Produk tidak ditemukan di cabang ini'; end if;

  -- Vouchers (type='physical' but category='VOUCHER') should be routed to 'konter'
  v_segment := case 
    when v_product.type = 'digital' then 'konter'
    when upper(coalesce(v_product.category, '')) = 'VOUCHER' then 'konter'
    else 'warung'
  end;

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

  insert into transactions (shift_id, staff_id, branch_id, source, status, total, payment_method, note, source_id, customer_ref, segment)
    values (v_shift.id, auth.uid(), v_shift.branch_id, 'manual', 'confirmed', v_total, p_payment, p_note,
            p_source_id, nullif(trim(coalesce(p_customer_ref,'')),''), v_segment)
    returning * into v_tx;

  insert into transaction_items (transaction_id, product_id, product_name, qty, unit_price, unit_cost)
    values (v_tx.id, v_product.id, v_name, v_qty, v_price, v_cost);
  return v_tx;
end; $function$;


-- 2. Redefine edit_sale with voucher classification logic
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
  
  -- Vouchers (type='physical' but category='VOUCHER') should be routed to 'konter'
  v_segment := case 
    when v_product.type = 'digital' then 'konter'
    when upper(coalesce(v_product.category, '')) = 'VOUCHER' then 'konter'
    else 'warung'
  end;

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


-- 3. Data Migration: Move the 3 incorrect voucher transactions from 'warung' to 'konter' laci
DO $$
DECLARE
  r RECORD;
  v_bal numeric(14,2);
  v_has_tx boolean;
BEGIN
  -- Check if these transactions exist (they only exist on the live/production database)
  SELECT EXISTS(
    SELECT 1 FROM public.transactions WHERE id = '55837bef-9b55-4c61-8169-e8824bffd2df'
  ) INTO v_has_tx;

  IF v_has_tx THEN
    -- A. Update the transactions' segment
    UPDATE public.transactions 
    SET segment = 'konter' 
    WHERE id IN (
      '55837bef-9b55-4c61-8169-e8824bffd2df',
      '3bc75c0b-b6c3-49cd-92dd-7aa9f3c2e08b',
      'da3b4364-e0a2-47ed-a732-6f845f98c28f'
    );

    -- B. Update the cash mutations' account_id to Konter Laci ('5d40755d-4691-49b0-bda7-9b77d8bfb1af')
    UPDATE public.cash_mutations
    SET account_id = '5d40755d-4691-49b0-bda7-9b77d8bfb1af'
    WHERE id IN (
      '608a6bad-6252-455e-a891-eb43702f056a',
      'c9f74747-92ed-4176-a980-05be92f40ed0',
      '6c7674dc-36ca-4afc-b001-6ec13ad5bc37'
    );

    -- C. Recalculate balance_after for Konter laci (account '5d40755d-4691-49b0-bda7-9b77d8bfb1af')
    v_bal := 0;
    FOR r IN 
      SELECT id, amount 
      FROM public.cash_mutations 
      WHERE account_id = '5d40755d-4691-49b0-bda7-9b77d8bfb1af' 
      ORDER BY created_at ASC, id ASC
    LOOP
      v_bal := v_bal + r.amount;
      UPDATE public.cash_mutations SET balance_after = v_bal WHERE id = r.id;
    END LOOP;

    -- D. Update the cash_accounts balance for Konter laci
    UPDATE public.cash_accounts 
    SET balance = v_bal, updated_at = now() 
    WHERE id = '5d40755d-4691-49b0-bda7-9b77d8bfb1af';

    -- E. Recalculate balance_after for Warung laci (account 'f93c2ea1-6d45-418f-8c5e-2fd7eab9e436')
    v_bal := 0;
    FOR r IN 
      SELECT id, amount 
      FROM public.cash_mutations 
      WHERE account_id = 'f93c2ea1-6d45-418f-8c5e-2fd7eab9e436' 
      ORDER BY created_at ASC, id ASC
    LOOP
      v_bal := v_bal + r.amount;
      UPDATE public.cash_mutations SET balance_after = v_bal WHERE id = r.id;
    END LOOP;

    -- F. Update the cash_accounts balance for Warung laci
    UPDATE public.cash_accounts 
    SET balance = v_bal, updated_at = now() 
    WHERE id = 'f93c2ea1-6d45-418f-8c5e-2fd7eab9e436';
  END IF;
END $$;
