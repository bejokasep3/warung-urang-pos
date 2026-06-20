-- Webhook rules & events per cabang

-- ── 1. Tambah kolom branch_id ────────────────────────────────────────────
ALTER TABLE public.webhook_events
  ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES public.branches(id);

ALTER TABLE public.webhook_rules
  ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES public.branches(id);

-- ── 2. Backfill webhook_events ───────────────────────────────────────────
-- Event yang punya transaksi → ambil branch dari transaksinya
UPDATE public.webhook_events e
  SET branch_id = t.branch_id
  FROM public.transactions t
  WHERE e.transaction_id = t.id
    AND e.branch_id IS NULL;

-- Event sisanya (tanpa transaksi) → cabang utama
UPDATE public.webhook_events e
  SET branch_id = (SELECT id FROM public.branches WHERE code = 'utama' LIMIT 1)
  WHERE e.branch_id IS NULL;

-- ── 3. Backfill webhook_rules → cabang utama ──────────────────────────────
UPDATE public.webhook_rules
  SET branch_id = (SELECT id FROM public.branches WHERE code = 'utama' LIMIT 1)
  WHERE branch_id IS NULL;

-- Rules harus selalu punya cabang — set NOT NULL
ALTER TABLE public.webhook_rules
  ALTER COLUMN branch_id SET NOT NULL;

-- ── 4. Index untuk query log per cabang per tanggal ──────────────────────
CREATE INDEX IF NOT EXISTS webhook_events_branch_created_idx
  ON public.webhook_events (branch_id, created_at DESC);

-- ── 5. Update RLS — scope per cabang ────────────────────────────────────
DROP POLICY IF EXISTS "webhook_events_admin" ON public.webhook_events;
CREATE POLICY "webhook_events_admin" ON public.webhook_events
  FOR ALL TO authenticated
  USING (
    public.is_admin() AND (
      public.is_super_admin()
      OR branch_id IS NULL
      OR branch_id = public.current_branch()
    )
  )
  WITH CHECK (
    public.is_admin() AND (
      public.is_super_admin()
      OR branch_id IS NULL
      OR branch_id = public.current_branch()
    )
  );

DROP POLICY IF EXISTS "webhook_rules_admin" ON public.webhook_rules;
CREATE POLICY "webhook_rules_admin" ON public.webhook_rules
  FOR ALL TO authenticated
  USING (
    public.is_admin() AND (
      public.is_super_admin()
      OR branch_id = public.current_branch()
    )
  )
  WITH CHECK (
    public.is_admin() AND (
      public.is_super_admin()
      OR branch_id = public.current_branch()
    )
  );
