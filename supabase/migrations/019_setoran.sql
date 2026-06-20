create table public.setoran (
  id            uuid primary key default gen_random_uuid(),
  branch_id     uuid not null references public.branches (id),
  segment       text not null check (segment in ('warung','konter')),
  amount        numeric(14,2) not null check (amount > 0),
  note          text,
  occurred_at   timestamptz not null default now(),
  status        text not null default 'held'
                  check (status in ('held','deposited')),
  deposited_at  timestamptz,
  deposit_note  text,
  created_by    uuid references public.profiles (id),
  created_at    timestamptz not null default now()
);

create index setoran_branch_idx on public.setoran (branch_id, occurred_at desc);
create index setoran_status_idx on public.setoran (status) where status = 'held';

alter table public.setoran enable row level security;

create policy setoran_sel on public.setoran for select
  using (public.is_super_admin() or public.is_owner() or branch_id = public.current_branch());

create policy setoran_ins on public.setoran for insert
  with check (public.is_admin() and (public.is_super_admin() or branch_id = public.current_branch()));

create policy setoran_upd on public.setoran for update
  using (public.is_admin() and (public.is_super_admin() or branch_id = public.current_branch()));

create policy setoran_del on public.setoran for delete
  using (public.is_admin() and (public.is_super_admin() or branch_id = public.current_branch()));

create or replace function public.setoran_transit_overview(p_branch_id uuid default null)
returns table (
  held_total      numeric,
  held_count      bigint,
  last_deposit_at timestamptz
)
language plpgsql stable security definer set search_path = public
as $$
declare v_bid uuid;
begin
  if not (public.is_admin() or public.is_owner()) then raise exception 'Akses ditolak'; end if;
  v_bid := p_branch_id;
  if v_bid is null and not (public.is_super_admin() or public.is_owner()) then
    v_bid := public.current_branch();
  end if;

  return query
  select
    coalesce(sum(s.amount) filter (where s.status = 'held'), 0),
    count(s.id) filter (where s.status = 'held'),
    max(s.deposited_at)
  from setoran s
  where (v_bid is null or s.branch_id = v_bid);
end;
$$;

grant execute on function public.setoran_transit_overview(uuid) to authenticated;
