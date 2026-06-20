-- Tambah kolom webhook_secret per cabang
ALTER TABLE public.branches
  ADD COLUMN webhook_secret text;

-- Unique index (partial: hanya value non-null)
CREATE UNIQUE INDEX branches_webhook_secret_idx
  ON public.branches (webhook_secret)
  WHERE webhook_secret IS NOT NULL;

-- Backfill secret acak untuk semua cabang aktif
UPDATE public.branches
  SET webhook_secret = encode(extensions.gen_random_bytes(18), 'hex')
  WHERE webhook_secret IS NULL;

-- RPC untuk regenerasi secret (security definer — hanya admin cabangnya atau super-admin)
CREATE OR REPLACE FUNCTION public.regenerate_branch_webhook_secret(p_branch_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_secret text;
BEGIN
  IF NOT (public.is_super_admin() OR (public.is_admin() AND p_branch_id = public.current_branch())) THEN
    RAISE EXCEPTION 'tidak berwenang';
  END IF;
  v_secret := encode(extensions.gen_random_bytes(18), 'hex');
  UPDATE public.branches SET webhook_secret = v_secret WHERE id = p_branch_id;
  RETURN v_secret;
END;
$$;

GRANT EXECUTE ON FUNCTION public.regenerate_branch_webhook_secret(uuid) TO authenticated;
