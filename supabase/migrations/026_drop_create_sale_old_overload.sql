-- 026_drop_create_sale_old_overload.sql
-- Hapus overload lama create_sale (tanpa p_cost) yang menyebabkan
-- "could not choose the best candidate function" saat Postgres tidak bisa
-- membedakan kedua overload karena semua parameter punya default.
-- Versi baru (dengan p_cost default null) sudah handle kedua kasus.
drop function if exists public.create_sale(
  uuid, numeric, public.payment_method, numeric, text, numeric, uuid, uuid, text
);
