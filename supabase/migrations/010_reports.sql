-- ── 1. Kolom margin per cabang ─────────────────────────────────────────────
alter table public.branches
  add column if not exists warung_margin_pct numeric(5,2) not null default 13;

-- ── 2. RPC report_monthly ──────────────────────────────────────────────────
create or replace function public.report_monthly(
  p_year    int,
  p_month   int,
  p_branch_id uuid default null
)
returns table (
  day            date,
  warung_omset   numeric,
  warung_tx      bigint,
  konter_omset   numeric,
  konter_profit  numeric,
  konter_tx      bigint
)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_from timestamptz;
  v_to   timestamptz;
  v_bid  uuid;
begin
  if not (public.is_admin() or public.is_owner()) then
    raise exception 'Akses ditolak';
  end if;

  -- Hitung range bulan dalam timezone Asia/Jakarta lalu konversi ke UTC
  v_from := (make_date(p_year, p_month, 1)::text || ' 00:00:00 Asia/Jakarta')::timestamptz;
  v_to   := (v_from + interval '1 month');

  -- Resolusi branch: kalau NULL & bukan super-admin/owner, pakai cabang sendiri
  v_bid := p_branch_id;
  if v_bid is null and not (public.is_super_admin() or public.is_owner()) then
    v_bid := public.current_branch();
  end if;

  return query
    with days as (
      select d::date as day
      from generate_series(v_from, v_to - interval '1 day', interval '1 day') as d
    ),
    tx_agg as (
      select
        (t.created_at at time zone 'Asia/Jakarta')::date as day,
        t.segment,
        sum(t.total) as omset,
        count(t.id)  as tx_cnt,
        coalesce(
          sum(
            (select sum((ti.unit_price - ti.unit_cost) * ti.qty)
             from transaction_items ti
             where ti.transaction_id = t.id)
          ), 0
        ) as profit
      from transactions t
      where t.status = 'confirmed'
        and t.created_at >= v_from
        and t.created_at <  v_to
        and (v_bid is null or t.branch_id = v_bid)
      group by 1, 2
    )
    select
      d.day,
      coalesce(w.omset,  0)   as warung_omset,
      coalesce(w.tx_cnt, 0)   as warung_tx,
      coalesce(k.omset,  0)   as konter_omset,
      coalesce(k.profit, 0)   as konter_profit,
      coalesce(k.tx_cnt, 0)   as konter_tx
    from days d
    left join tx_agg w on w.day = d.day and w.segment = 'warung'
    left join tx_agg k on k.day = d.day and k.segment = 'konter'
    order by d.day;
end;
$$;

grant execute on function public.report_monthly(int, int, uuid) to authenticated;

-- ── 3. RPC set_warung_margin ───────────────────────────────────────────────
create or replace function public.set_warung_margin(
  p_branch_id uuid,
  p_pct       numeric
)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Akses ditolak';
  end if;
  -- Admin biasa hanya boleh set cabangnya sendiri
  if not public.is_super_admin() and p_branch_id <> public.current_branch() then
    raise exception 'Akses ditolak: bukan cabang Anda';
  end if;
  update public.branches
  set warung_margin_pct = greatest(0, least(100, p_pct))
  where id = p_branch_id;
end;
$$;

grant execute on function public.set_warung_margin(uuid, numeric) to authenticated;
