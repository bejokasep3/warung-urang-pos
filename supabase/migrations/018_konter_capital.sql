create type public.capital_kind as enum ('baseline','injeksi','prive','adjust');

create table public.capital_movements (
  id          uuid primary key default gen_random_uuid(),
  branch_id   uuid not null references public.branches (id),
  kind        public.capital_kind not null,
  amount      numeric(14,2) not null,
  note        text,
  occurred_at timestamptz not null default now(),
  created_by  uuid references public.profiles (id),
  created_at  timestamptz not null default now()
);

create index capital_movements_branch_idx on public.capital_movements (branch_id, occurred_at desc);

alter table public.capital_movements enable row level security;

create policy capital_sel on public.capital_movements for select
  using (public.is_super_admin() or branch_id = public.current_branch());

create policy capital_ins on public.capital_movements for insert
  with check (public.is_admin() and (public.is_super_admin() or branch_id = public.current_branch()));

create policy capital_del on public.capital_movements for delete
  using (public.is_admin() and (public.is_super_admin() or branch_id = public.current_branch()));

create or replace function public.konter_capital_overview(p_branch_id uuid default null)
returns table (
  modal_awal      numeric,
  modal_awal_date timestamptz,
  aset_dompet     numeric,
  laba_konter     numeric,
  total_injeksi   numeric,
  total_prive     numeric
)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_bid      uuid;
  v_base_at  timestamptz;
  v_base_amt numeric;
begin
  if not (public.is_admin() or public.is_owner()) then raise exception 'Akses ditolak'; end if;
  v_bid := p_branch_id;
  if v_bid is null and not (public.is_super_admin() or public.is_owner()) then
    v_bid := public.current_branch();
  end if;

  select cm.amount, cm.occurred_at into v_base_amt, v_base_at
  from capital_movements cm
  where cm.kind = 'baseline' and (v_bid is null or cm.branch_id = v_bid)
  order by cm.occurred_at desc limit 1;

  return query
  select
    coalesce(v_base_amt, 0),
    v_base_at,
    coalesce((
      select sum(d.balance) from deposit_sources d
      where d.is_active and (v_bid is null or d.branch_id = v_bid)
    ), 0),
    coalesce((
      select sum((ti.unit_price - ti.unit_cost) * ti.qty)
      from transaction_items ti
      join transactions t on t.id = ti.transaction_id
      where t.status = 'confirmed' and t.segment = 'konter'
        and (v_base_at is null or t.created_at >= v_base_at)
        and (v_bid is null or t.branch_id = v_bid)
    ), 0),
    coalesce((
      select sum(cm.amount) from capital_movements cm
      where cm.kind = 'injeksi' and (v_bid is null or cm.branch_id = v_bid)
        and (v_base_at is null or cm.occurred_at >= v_base_at)
    ), 0),
    coalesce((
      select sum(cm.amount) from capital_movements cm
      where cm.kind = 'prive' and (v_bid is null or cm.branch_id = v_bid)
        and (v_base_at is null or cm.occurred_at >= v_base_at)
    ), 0);
end;
$$;

grant execute on function public.konter_capital_overview(uuid) to authenticated;
