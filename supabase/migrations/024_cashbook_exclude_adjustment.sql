-- 024_cashbook_exclude_adjustment.sql
-- Keluarkan tipe non-kasir (adjustment, isi_emoney, transfer) dari kolom
-- cash_in / cash_out buku kas. Tipe-tipe ini adalah operasi admin (penyesuaian
-- manual, isi dompet dari brankas, transfer antar brankas) — bukan arus kasir.
-- Agar saldo akhir buku kas tetap cocok dengan saldo live, semua mutasi
-- non-kasir dalam bulan itu dilipat ke saldo awal (opening) baris pertama.

create or replace function public.cash_book_monthly(
  p_year     int,
  p_month    int,
  p_segment  text,
  p_branch_id uuid default null
)
returns table (
  day      date,
  opening  numeric(14,2),
  cash_in  numeric(14,2),
  cash_out numeric(14,2),
  closing  numeric(14,2)
)
language plpgsql security definer stable
set search_path = public as $$
declare
  v_branch      uuid;
  v_month_start date;
  v_month_end   date;
begin
  if not (public.is_admin() or public.is_owner()) then
    raise exception 'Unauthorized';
  end if;

  v_branch := coalesce(p_branch_id, public.current_branch());

  if not (public.is_super_admin() or public.is_owner() or v_branch = public.current_branch()) then
    raise exception 'Unauthorized';
  end if;

  v_month_start := make_date(p_year, p_month, 1);
  v_month_end   := (v_month_start + interval '1 month')::date;

  return query
  with accounts as (
    select ca.id
    from   public.cash_accounts ca
    where  ca.branch_id = v_branch
      and  ca.segment   = p_segment
  ),
  -- Saldo tiap akun sesaat sebelum bulan ini (balance_after terakhir sebelum bulan)
  pre_bal as (
    select coalesce(sum(x.bal), 0::numeric(14,2)) as total
    from (
      select distinct on (cm.account_id)
        cm.balance_after as bal
      from   public.cash_mutations cm
      where  cm.account_id in (select id from accounts)
        and  cm.created_at  < v_month_start
      order  by cm.account_id, cm.created_at desc
    ) x
  ),
  -- Net mutasi non-kasir dalam bulan ini → dilipat ke opening, bukan ke flow
  -- Tipe non-kasir: adjustment (koreksi manual), isi_emoney (topup dompet dari brankas),
  -- transfer (antar brankas warung↔konter)
  adj_in_month as (
    select coalesce(sum(cm.amount), 0::numeric) as total
    from   public.cash_mutations cm
    where  cm.account_id in (select id from accounts)
      and  cm.created_at >= v_month_start
      and  cm.created_at  < v_month_end
      and  cm.type in ('adjustment', 'isi_emoney', 'transfer')
  ),
  -- Agregasi harian — HANYA operasional kasir (exclude tipe non-kasir di atas)
  daily as (
    select
      cm.created_at::date as day,
      sum(case when cm.amount > 0 then  cm.amount else 0::numeric end) as cash_in,
      sum(case when cm.amount < 0 then -cm.amount else 0::numeric end) as cash_out
    from   public.cash_mutations cm
    where  cm.account_id in (select id from accounts)
      and  cm.created_at >= v_month_start
      and  cm.created_at  < v_month_end
      and  cm.type not in ('adjustment', 'isi_emoney', 'transfer')
    group  by cm.created_at::date
  ),
  -- Semua hari dalam bulan (generate_series agar tidak ada hari kosong)
  all_days as (
    select d::date as day
    from   generate_series(v_month_start, v_month_end - interval '1 day', '1 day') d
  ),
  joined as (
    select
      ad.day,
      coalesce(d.cash_in,  0::numeric) as cash_in,
      coalesce(d.cash_out, 0::numeric) as cash_out
    from   all_days ad
    left   join daily d on d.day = ad.day
  ),
  -- Saldo berjalan: opening hari 1 = pre_bal + adj_in_month (non-kasir terlipat di sini)
  -- opening hari N = opening hari 1 + Σ net kasir hari 1 .. N-1
  running as (
    select
      j.day,
      j.cash_in,
      j.cash_out,
      ((select total from pre_bal) + (select total from adj_in_month)) +
        coalesce(
          sum(j.cash_in - j.cash_out) over (
            order by j.day
            rows between unbounded preceding and 1 preceding
          ),
          0
        ) as opening
    from joined j
  )
  select
    r.day,
    round(r.opening,                           2)::numeric(14,2) as opening,
    round(r.cash_in,                           2)::numeric(14,2) as cash_in,
    round(r.cash_out,                          2)::numeric(14,2) as cash_out,
    round(r.opening + r.cash_in - r.cash_out,  2)::numeric(14,2) as closing
  from running r
  order by r.day;
end;
$$;

grant execute on function public.cash_book_monthly(int, int, text, uuid) to authenticated;
