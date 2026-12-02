-- ============================================================
-- 046_fix_cash_book_monthly_opening.sql
-- 1. Hitung pre_bal cash_book_monthly('warung') dari saldo live
--    dikurangi mutasi bulan berjalan agar kebal terhadap:
--    - dua mutasi dengan created_at identik dalam 1 transaksi (tanpa urutan deterministik)
--    - shift lintas tengah malam (started_at < awal bulan, ended_at >= awal bulan)
-- 2. Lipat tipe 'adjustment' (kalibrasi saldo fisik) ke Opening hari terkait
--    supaya Opening hari berjalan langsung mencerminkan saldo hasil kalibrasi.
-- ============================================================

CREATE OR REPLACE FUNCTION public.cash_book_monthly(
  p_year      int,
  p_month     int,
  p_segment   text,
  p_branch_id uuid DEFAULT NULL
)
RETURNS TABLE (
  day      date,
  opening  numeric(14,2),
  cash_in  numeric(14,2),
  cash_out numeric(14,2),
  closing  numeric(14,2)
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_branch         uuid;
  v_month_start    date;
  v_month_end      date;
  v_month_start_tz timestamptz;
  v_month_end_tz   timestamptz;
BEGIN
  IF NOT (public.is_admin() OR public.is_owner()) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  v_branch := COALESCE(p_branch_id, public.current_branch());

  IF NOT (public.is_super_admin() OR public.is_owner() OR v_branch = public.current_branch()) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  v_month_start    := make_date(p_year, p_month, 1);
  v_month_end      := (v_month_start + interval '1 month')::date;
  v_month_start_tz := (v_month_start::text || ' 00:00:00 Asia/Jakarta')::timestamptz;
  v_month_end_tz   := (v_month_end::text   || ' 00:00:00 Asia/Jakarta')::timestamptz;

  IF p_segment = 'warung' THEN
    RETURN QUERY
    WITH accounts AS (
      SELECT ca.id
      FROM public.cash_accounts ca
      WHERE ca.branch_id = v_branch
        AND ca.segment   = 'warung'
    ),
    live_bal AS (
      SELECT COALESCE(SUM(ca.balance), 0::numeric(14,2)) AS total
      FROM public.cash_accounts ca
      WHERE ca.branch_id = v_branch
        AND ca.segment   = 'warung'
    ),
    deltas_since_start AS (
      SELECT COALESCE(SUM(cm.amount), 0::numeric(14,2)) AS total
      FROM public.cash_mutations cm
      LEFT JOIN public.shifts s ON s.id = cm.ref_shift_id
      WHERE cm.account_id IN (SELECT id FROM accounts)
        AND cm.created_at >= v_month_start_tz
        AND NOT (
          cm.type IN ('shift_open', 'shift_close', 'sale', 'void')
          AND s.id IS NOT NULL
          AND s.started_at < v_month_start_tz
        )
    ),
    pre_bal AS (
      SELECT ((SELECT total FROM live_bal) - (SELECT total FROM deltas_since_start))::numeric(14,2) AS total
    ),
    daily_raw AS (
      -- 1. Shifts: operational cash_in (closing - opening) and cash_out (expense)
      SELECT
        (s.started_at AT TIME ZONE 'Asia/Jakarta')::date AS day,
        SUM(COALESCE(s.closing_cash_warung, 0) - s.opening_cash_warung) AS cash_in,
        SUM(COALESCE(s.expense_warung, 0)) AS cash_out,
        0::numeric AS adj_delta,
        0::numeric AS other_non_ops
      FROM public.shifts s
      WHERE s.status = 'closed'
        AND s.branch_id = v_branch
        AND s.started_at >= v_month_start_tz
        AND s.started_at <  v_month_end_tz
      GROUP BY 1

      UNION ALL

      -- 2. Cash mutations non-operasional:
      --    'adjustment' dilipat ke opening hari itu, sisanya (mis. setoran) ke closing
      SELECT
        (cm.created_at AT TIME ZONE 'Asia/Jakarta')::date AS day,
        0::numeric AS cash_in,
        0::numeric AS cash_out,
        SUM(CASE WHEN cm.type = 'adjustment' THEN cm.amount ELSE 0::numeric END) AS adj_delta,
        SUM(CASE WHEN cm.type <> 'adjustment' THEN cm.amount ELSE 0::numeric END) AS other_non_ops
      FROM public.cash_mutations cm
      WHERE cm.account_id IN (SELECT id FROM accounts)
        AND cm.created_at >= v_month_start_tz
        AND cm.created_at <  v_month_end_tz
        AND cm.type NOT IN ('shift_open', 'shift_close', 'sale', 'void')
      GROUP BY 1
    ),
    daily_ops AS (
      SELECT
        dr.day,
        SUM(dr.cash_in)       AS cash_in,
        SUM(dr.cash_out)      AS cash_out,
        SUM(dr.adj_delta)     AS adj_delta,
        SUM(dr.other_non_ops) AS other_non_ops
      FROM daily_raw dr
      GROUP BY dr.day
    ),
    all_days AS (
      SELECT d::date AS day
      FROM generate_series(v_month_start, v_month_end - interval '1 day', '1 day') d
    ),
    joined AS (
      SELECT
        ad.day,
        COALESCE(d.cash_in,       0::numeric) AS cash_in,
        COALESCE(d.cash_out,      0::numeric) AS cash_out,
        COALESCE(d.adj_delta,     0::numeric) AS adj_delta,
        COALESCE(d.other_non_ops, 0::numeric) AS other_non_ops
      FROM all_days ad
      LEFT JOIN daily_ops d ON d.day = ad.day
    ),
    running AS (
      SELECT
        j.day,
        j.cash_in,
        j.cash_out,
        j.other_non_ops,
        (SELECT total FROM pre_bal)
          + COALESCE(
              SUM(j.cash_in - j.cash_out + j.adj_delta + j.other_non_ops) OVER (
                ORDER BY j.day
                ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
              ),
              0
            )
          + j.adj_delta AS opening
      FROM joined j
    )
    SELECT
      r.day,
      ROUND(r.opening,                                          2)::numeric(14,2) AS opening,
      ROUND(r.cash_in,                                          2)::numeric(14,2) AS cash_in,
      ROUND(r.cash_out,                                         2)::numeric(14,2) AS cash_out,
      ROUND(r.opening + r.cash_in - r.cash_out + r.other_non_ops, 2)::numeric(14,2) AS closing
    FROM running r
    ORDER BY r.day;
  ELSE
    RETURN QUERY
    WITH daily_tx AS (
      SELECT
        (t.created_at AT TIME ZONE 'Asia/Jakarta')::date AS day,
        COALESCE(SUM(t.total), 0) AS cash_in,
        COALESCE(
          SUM(
            (SELECT SUM((ti.unit_price - ti.unit_cost) * ti.qty)
             FROM public.transaction_items ti
             WHERE ti.transaction_id = t.id)
          ), 0
        ) AS profit
      FROM public.transactions t
      WHERE t.status = 'confirmed'
        AND t.segment = 'konter'
        AND t.created_at >= v_month_start_tz
        AND t.created_at <  v_month_end_tz
        AND t.branch_id = v_branch
      GROUP BY 1
    ),
    daily_expense AS (
      SELECT
        (s.started_at AT TIME ZONE 'Asia/Jakarta')::date AS day,
        COALESCE(SUM(s.expense_konter), 0) AS cash_out
      FROM public.shifts s
      WHERE s.status = 'closed'
        AND s.branch_id = v_branch
        AND s.started_at >= v_month_start_tz
        AND s.started_at <  v_month_end_tz
      GROUP BY 1
    ),
    all_days AS (
      SELECT d::date AS day
      FROM generate_series(v_month_start, v_month_end - interval '1 day', '1 day') d
    )
    SELECT
      ad.day,
      COALESCE(dt.profit,   0::numeric)::numeric(14,2) AS opening,
      COALESCE(dt.cash_in,  0::numeric)::numeric(14,2) AS cash_in,
      COALESCE(de.cash_out, 0::numeric)::numeric(14,2) AS cash_out,
      0::numeric(14,2) AS closing
    FROM all_days ad
    LEFT JOIN daily_tx dt ON dt.day = ad.day
    LEFT JOIN daily_expense de ON de.day = ad.day
    ORDER BY ad.day;
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.cash_book_monthly(int, int, text, uuid) TO authenticated;
