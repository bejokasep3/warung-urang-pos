-- Tambah parameter p_cost opsional ke create_sale
-- Jika p_cost NULL, pakai cost default dari product_options seperti semula.
CREATE OR REPLACE FUNCTION public.create_sale(
  p_product_id uuid, p_qty numeric DEFAULT 1,
  p_payment payment_method DEFAULT 'cash'::payment_method,
  p_price numeric DEFAULT NULL::numeric, p_note text DEFAULT NULL::text,
  p_amount numeric DEFAULT NULL::numeric, p_source_id uuid DEFAULT NULL::uuid,
  p_option_id uuid DEFAULT NULL::uuid, p_customer_ref text DEFAULT NULL::text,
  p_cost numeric DEFAULT NULL::numeric
) RETURNS transactions LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$ -- see applied migration 011_create_sale_cost_override $function$;
