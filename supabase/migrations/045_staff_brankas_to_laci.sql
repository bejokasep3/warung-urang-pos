-- ============================================================
-- 045_staff_brankas_to_laci.sql
-- Izinkan kasir memindahkan saldo fisik dari Brankas ke Laci
-- (segmen 'warung' maupun 'konter') selama shift aktif.
-- ============================================================

CREATE OR REPLACE FUNCTION public.staff_brankas_to_laci(
  p_segment text,
  p_amount  numeric,
  p_note    text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_shift shifts%rowtype;
  v_note  text;
BEGIN
  IF p_segment NOT IN ('warung', 'konter') THEN
    RAISE EXCEPTION 'Segmen kas tidak valid';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Nominal harus lebih dari 0';
  END IF;

  SELECT * INTO v_shift
  FROM public.shifts
  WHERE staff_id = auth.uid() AND status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tidak ada shift aktif';
  END IF;
  IF v_shift.branch_id IS NULL THEN
    RAISE EXCEPTION 'Shift tidak terhubung ke cabang';
  END IF;

  v_note := COALESCE(
    NULLIF(trim(p_note), ''),
    'Pindah Brankas ke Laci (' || initcap(p_segment) || ')'
  );

  -- 1. Pindahkan kas fisik: Brankas (-), Laci (+)
  PERFORM public._cash_move(
    v_shift.branch_id,
    p_segment,
    'brankas',
    -p_amount,
    'transfer',
    v_shift.id,
    'cash:' || p_segment || ':laci',
    v_note
  );
  PERFORM public._cash_move(
    v_shift.branch_id,
    p_segment,
    'laci',
    +p_amount,
    'transfer',
    v_shift.id,
    'cash:' || p_segment || ':brankas',
    v_note
  );

  -- 2. Tambah modal awal laci di shift agar hitungan tutup shift & omset warung akurat
  IF p_segment = 'konter' THEN
    UPDATE public.shifts
      SET opening_cash = opening_cash + p_amount
      WHERE id = v_shift.id;
  ELSE
    UPDATE public.shifts
      SET opening_cash_warung = opening_cash_warung + p_amount
      WHERE id = v_shift.id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.staff_brankas_to_laci(text, numeric, text) FROM public;
GRANT EXECUTE ON FUNCTION public.staff_brankas_to_laci(text, numeric, text) TO authenticated;
