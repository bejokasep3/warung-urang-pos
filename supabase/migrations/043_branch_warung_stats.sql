-- 043_branch_warung_stats.sql
-- RPC per-cabang: omset warung total + min/max harian (untuk tabel performa dashboard global)

create or replace function public.branch_warung_stats(p_from timestamptz, p_to timestamptz)
returns table (
  branch_id uuid,
  branch_name text,
  branch_code text,
  warung_revenue numeric,
  warung_active_days bigint,
  warung_day_min numeric,
  warung_day_max numeric
)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not (public.is_admin() or public.is_owner()) then
    raise exception 'Akses ditolak';
  end if;

  return query
  with warung_shifts as (
    select
      (s.started_at at time zone 'Asia/Jakarta')::date as day,
      s.branch_id,
      coalesce(sum(coalesce(s.closing_cash_warung, 0) - s.opening_cash_warung), 0) as kas_delta
    from shifts s
    where s.status = 'closed'
      and s.started_at >= p_from and s.started_at < p_to
    group by 1, 2
  ),
  warung_setoran as (
    select
      (st.occurred_at at time zone 'Asia/Jakarta')::date as day,
      st.branch_id,
      coalesce(sum(st.amount), 0) as setoran
    from setoran st
    where st.segment = 'warung'
      and st.occurred_at >= p_from and st.occurred_at < p_to
    group by 1, 2
  ),
  all_branch_days as (
    select day, branch_id from warung_shifts
    union
    select day, branch_id from warung_setoran
  ),
  daily_per_branch as (
    select
      abd.day,
      abd.branch_id,
      coalesce(ws.kas_delta, 0) + coalesce(wst.setoran, 0) as day_revenue
    from all_branch_days abd
    left join warung_shifts ws on ws.day = abd.day and ws.branch_id = abd.branch_id
    left join warung_setoran wst on wst.day = abd.day and wst.branch_id = abd.branch_id
  ),
  branch_agg as (
    select
      dpb.branch_id,
      sum(dpb.day_revenue) as warung_revenue,
      count(*) filter (where dpb.day_revenue > 0) as warung_active_days,
      min(dpb.day_revenue) filter (where dpb.day_revenue > 0) as warung_day_min,
      max(dpb.day_revenue) filter (where dpb.day_revenue > 0) as warung_day_max
    from daily_per_branch dpb
    group by dpb.branch_id
  )
  select
    b.id,
    b.name,
    b.code,
    coalesce(ba.warung_revenue, 0)::numeric,
    coalesce(ba.warung_active_days, 0)::bigint,
    coalesce(ba.warung_day_min, 0)::numeric,
    coalesce(ba.warung_day_max, 0)::numeric
  from branches b
  left join branch_agg ba on ba.branch_id = b.id
  where b.is_active
  order by b.name;
end;
$$;

grant execute on function public.branch_warung_stats(timestamptz, timestamptz) to authenticated;
