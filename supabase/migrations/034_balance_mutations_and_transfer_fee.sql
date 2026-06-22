-- 034_balance_mutations_and_transfer_fee.sql
-- Mendukung fitur pindah/mutasi saldo oleh staff dan biaya transfer admin bank (Opsi A)

-- 1. Update create_sale to support cost override for open_amount pricing mode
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

  insert into transactions (shift_id, staff_id, branch_id, source, status, total, payment_method, note, source_id, customer_ref, segment)
    values (v_shift.id, auth.uid(), v_shift.branch_id, 'manual', 'confirmed', v_total, p_payment, p_note,
            p_source_id, nullif(trim(coalesce(p_customer_ref,'')),''), v_segment)
    returning * into v_tx;

  insert into transaction_items (transaction_id, product_id, product_name, qty, unit_price, unit_cost)
    values (v_tx.id, v_product.id, v_name, v_qty, v_price, v_cost);
  return v_tx;
end; $function$;

-- 2. Create staff_transfer_deposit RPC function
CREATE OR REPLACE FUNCTION public.staff_transfer_deposit(
  p_from_source_id uuid,
  p_to_source_id uuid,
  p_amount numeric,
  p_fee numeric DEFAULT 0
) RETURNS void 
  LANGUAGE plpgsql 
  SECURITY DEFINER 
  SET search_path TO 'public'
AS $$
declare
  v_from_name text;
  v_to_name text;
  v_shift_id uuid;
  v_branch_id uuid;
begin
  if p_amount <= 0 or p_fee < 0 then raise exception 'Nominal tidak valid'; end if;
  
  -- Dapatkan shift aktif staff
  select id, branch_id into v_shift_id, v_branch_id from shifts 
    where staff_id = auth.uid() and status = 'active';
  if not found then raise exception 'Tidak ada shift aktif'; end if;
  
  select name into v_from_name from deposit_sources where id = p_from_source_id and branch_id = v_branch_id;
  if not found then raise exception 'Dompet asal tidak ditemukan'; end if;
  
  select name into v_to_name from deposit_sources where id = p_to_source_id and branch_id = v_branch_id;
  if not found then raise exception 'Dompet tujuan tidak ditemukan'; end if;
  
  -- Potong saldo asal
  update deposit_sources set balance = balance - (p_amount + p_fee) where id = p_from_source_id;
  insert into deposit_mutations (source_id, amount, type, note)
    values (p_from_source_id, -(p_amount + p_fee), 'adjustment', 'Transfer ke ' || v_to_name || ' (Biaya: ' || p_fee::bigint || ')');
    
  -- Tambah saldo tujuan
  update deposit_sources set balance = balance + p_amount where id = p_to_source_id;
  insert into deposit_mutations (source_id, amount, type, note)
    values (p_to_source_id, p_amount, 'adjustment', 'Transfer dari ' || v_from_name);
end;
$$;

-- 3. Create staff_topup_deposit_from_cash RPC function
CREATE OR REPLACE FUNCTION public.staff_topup_deposit_from_cash(
  p_to_source_id uuid,
  p_cash_kind text, -- 'laci' | 'brankas'
  p_amount numeric,
  p_fee numeric DEFAULT 0
) RETURNS void 
  LANGUAGE plpgsql 
  SECURITY DEFINER 
  SET search_path TO 'public'
AS $$
declare
  v_shift_id uuid;
  v_branch_id uuid;
  v_to_name text;
begin
  if p_amount <= 0 or p_fee < 0 then raise exception 'Nominal tidak valid'; end if;
  if p_cash_kind not in ('laci', 'brankas') then raise exception 'Jenis kas tidak valid'; end if;
  
  -- Dapatkan shift aktif staff
  select id, branch_id into v_shift_id, v_branch_id from shifts 
    where staff_id = auth.uid() and status = 'active';
  if not found then raise exception 'Tidak ada shift aktif'; end if;
  
  select name into v_to_name from deposit_sources where id = p_to_source_id and branch_id = v_branch_id;
  if not found then raise exception 'Dompet tujuan tidak ditemukan'; end if;
  
  -- 1. Kurangi kas fisik konter
  perform public._cash_move(v_branch_id, 'konter', p_cash_kind, -(p_amount + p_fee), 'topup_dompet', v_shift_id, null, 'Top Up ' || v_to_name || ' (Biaya: ' || p_fee::bigint || ')');
  
  -- 2. Tambah saldo dompet
  update deposit_sources set balance = balance + p_amount where id = p_to_source_id;
  insert into deposit_mutations (source_id, amount, type, note)
    values (p_to_source_id, p_amount, 'topup', 'Top Up dari Kas ' || p_cash_kind);
end;
$$;

-- 4. Grant execute permission
grant execute on function public.staff_transfer_deposit(uuid, uuid, numeric, numeric) to authenticated;
grant execute on function public.staff_topup_deposit_from_cash(uuid, text, numeric, numeric) to authenticated;
