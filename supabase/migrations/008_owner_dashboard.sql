-- ── 1. Helper is_owner() ─────────────────────────────────────────────────
create or replace function public.is_owner()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role = 'owner' and is_active
  );
$$;

revoke all on function public.is_owner() from public;
grant execute on function public.is_owner() to authenticated;

-- ── 2. revenue_series: invoker → definer + guard ──────────────────────────
create or replace function public.revenue_series(
  p_from timestamptz, p_to timestamptz, p_branch_id uuid default null
)
returns table (day date, revenue numeric, net_profit numeric, tx_count bigint)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not (public.is_admin() or public.is_owner()) then
    raise exception 'Akses ditolak';
  end if;
  return query
    select
      (t.created_at at time zone 'Asia/Jakarta')::date,
      coalesce(sum(t.total), 0),
      coalesce(sum(p.profit), 0),
      count(t.id)
    from transactions t
    left join (
      select transaction_id, sum((unit_price - unit_cost) * qty) as profit
      from transaction_items group by transaction_id
    ) p on p.transaction_id = t.id
    where t.status = 'confirmed'
      and t.created_at >= p_from and t.created_at < p_to
      and (p_branch_id is null or t.branch_id = p_branch_id)
    group by 1 order by 1;
end;
$$;

grant execute on function public.revenue_series(timestamptz, timestamptz, uuid) to authenticated;

-- ── 3. segment_summary: invoker → definer + guard ─────────────────────────
create or replace function public.segment_summary(
  p_from timestamptz, p_to timestamptz, p_branch_id uuid default null
)
returns table (segment text, revenue numeric, net_profit numeric, tx_count bigint)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not (public.is_admin() or public.is_owner()) then
    raise exception 'Akses ditolak';
  end if;
  return query
    select
      t.segment,
      coalesce(sum(t.total), 0),
      coalesce(sum(p.profit), 0),
      count(t.id)
    from transactions t
    left join (
      select transaction_id, sum((unit_price - unit_cost) * qty) as profit
      from transaction_items group by transaction_id
    ) p on p.transaction_id = t.id
    where t.status = 'confirmed'
      and t.created_at >= p_from and t.created_at < p_to
      and (p_branch_id is null or t.branch_id = p_branch_id)
    group by t.segment;
end;
$$;

grant execute on function public.segment_summary(timestamptz, timestamptz, uuid) to authenticated;

-- ── 4. shift_leaderboard: invoker → definer + guard ──────────────────────
create or replace function public.shift_leaderboard(
  p_from timestamptz, p_to timestamptz, p_branch_id uuid default null
)
returns table (
  staff_id uuid, display_name text, shift_count bigint,
  total_sales numeric, total_tx bigint, total_minutes numeric
)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not (public.is_admin() or public.is_owner()) then
    raise exception 'Akses ditolak';
  end if;
  return query
    with shift_stats as (
      select
        s.staff_id, s.id,
        extract(epoch from (coalesce(s.ended_at, now()) - s.started_at)) / 60 as minutes,
        coalesce(tx.sales, 0) as sales,
        coalesce(tx.cnt, 0) as cnt
      from shifts s
      left join (
        select shift_id, sum(total) as sales, count(*) as cnt
        from transactions where status = 'confirmed' group by shift_id
      ) tx on tx.shift_id = s.id
      where s.started_at >= p_from and s.started_at < p_to
        and (p_branch_id is null or s.branch_id = p_branch_id)
    )
    select
      pr.id, pr.display_name,
      count(ss.id),
      coalesce(sum(ss.sales), 0),
      coalesce(sum(ss.cnt), 0)::bigint,
      coalesce(sum(ss.minutes), 0)
    from shift_stats ss
    join profiles pr on pr.id = ss.staff_id
    group by pr.id, pr.display_name
    order by 4 desc;
end;
$$;

grant execute on function public.shift_leaderboard(timestamptz, timestamptz, uuid) to authenticated;

-- ── 5. branch_overview: rollup per cabang ────────────────────────────────
create or replace function public.branch_overview(p_from timestamptz, p_to timestamptz)
returns table (
  branch_id uuid, branch_name text, branch_code text,
  revenue numeric, net_profit numeric, tx_count bigint,
  warung_revenue numeric, konter_revenue numeric,
  active_shift_count bigint, wallet_balance numeric, pending_count bigint
)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not (public.is_admin() or public.is_owner()) then
    raise exception 'Akses ditolak';
  end if;
  return query
    with tx as (
      select
        t.branch_id, t.segment, t.total, t.id,
        coalesce(pi.profit, 0) as profit
      from transactions t
      left join (
        select transaction_id, sum((unit_price - unit_cost) * qty) as profit
        from transaction_items group by transaction_id
      ) pi on pi.transaction_id = t.id
      where t.status = 'confirmed'
        and t.created_at >= p_from and t.created_at < p_to
    )
    select
      b.id,
      b.name,
      b.code,
      coalesce(sum(tx.total), 0),
      coalesce(sum(tx.profit), 0),
      count(tx.id),
      coalesce(sum(tx.total) filter (where tx.segment = 'warung'), 0),
      coalesce(sum(tx.total) filter (where tx.segment = 'konter'), 0),
      (select count(*) from shifts s where s.branch_id = b.id and s.status = 'active'),
      (select coalesce(sum(ds.balance), 0) from deposit_sources ds where ds.branch_id = b.id and ds.is_active),
      (select count(*) from transactions t2 where t2.branch_id = b.id and t2.status = 'pending_review')
    from branches b
    left join tx on tx.branch_id = b.id
    where b.is_active
    group by b.id, b.name, b.code
    order by b.name;
end;
$$;

revoke all on function public.branch_overview(timestamptz, timestamptz) from public;
grant execute on function public.branch_overview(timestamptz, timestamptz) to authenticated;
