-- 033_drop_obsolete_function_overloads.sql
-- Drop obsolete function overloads to prevent ambiguity in PostgREST RPC routing

drop function if exists public.revenue_series(timestamp with time zone, timestamp with time zone);
drop function if exists public.shift_leaderboard(timestamp with time zone, timestamp with time zone);
drop function if exists public.start_shift(numeric, text);
drop function if exists public.create_sale(uuid, numeric, payment_method, numeric, text, numeric);
