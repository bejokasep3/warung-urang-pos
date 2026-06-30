-- 044: current_branch() ikut shift aktif + start_shift terima p_branch_id opsional
--
-- Sebelumnya: current_branch() selalu baca profiles.branch_id → staff yang bertugas
-- di cabang lain tetap tercatat di home branch mereka (RLS, create_sale, kas, semua salah).
--
-- Sekarang:
-- 1. current_branch() → cek shift aktif dulu, fallback ke profil (admin/sebelum shift).
-- 2. start_shift() → terima p_branch_id opsional; jika diisi pakai itu, else home branch.

-- 1. current_branch()
CREATE OR REPLACE FUNCTION public.current_branch() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT branch_id FROM shifts
     WHERE staff_id = auth.uid() AND status = 'active'
     LIMIT 1),
    (SELECT branch_id FROM profiles WHERE id = auth.uid())
  )
$$;

-- 2. start_shift() — tambah p_branch_id uuid default null
CREATE OR REPLACE FUNCTION public.start_shift(
  p_opening_cash        numeric,
  p_photo_path          text,
  p_opening_cash_warung numeric DEFAULT 0,
  p_branch_id           uuid    DEFAULT NULL
) RETURNS shifts
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_shift  shifts%rowtype;
  v_branch uuid;
BEGIN
  SELECT COALESCE(p_branch_id, branch_id) INTO v_branch
  FROM profiles WHERE id = auth.uid() AND is_active;
  IF v_branch IS NULL THEN RAISE EXCEPTION 'Akun tidak terhubung ke cabang'; END IF;
  IF EXISTS (SELECT 1 FROM shifts WHERE staff_id = auth.uid() AND status = 'active') THEN
    RAISE EXCEPTION 'Masih ada shift aktif';
  END IF;

  INSERT INTO shifts (staff_id, branch_id, opening_cash, opening_cash_warung, attendance_photo_path)
    VALUES (auth.uid(), v_branch, COALESCE(p_opening_cash, 0), COALESCE(p_opening_cash_warung, 0), p_photo_path)
    RETURNING * INTO v_shift;

  PERFORM public._cash_move(v_branch, 'konter', 'brankas', -COALESCE(p_opening_cash, 0),        'shift_open', v_shift.id);
  PERFORM public._cash_move(v_branch, 'konter', 'laci',    +COALESCE(p_opening_cash, 0),        'shift_open', v_shift.id);
  PERFORM public._cash_move(v_branch, 'warung', 'brankas', -COALESCE(p_opening_cash_warung, 0), 'shift_open', v_shift.id);
  PERFORM public._cash_move(v_branch, 'warung', 'laci',    +COALESCE(p_opening_cash_warung, 0), 'shift_open', v_shift.id);

  RETURN v_shift;
END; $$;
