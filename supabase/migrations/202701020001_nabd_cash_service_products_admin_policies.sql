alter table public.service_products
  add column if not exists price_amount numeric(20,6),
  add column if not exists provider_product_code text,
  add column if not exists sort_order integer not null default 0,
  add column if not exists product_metadata jsonb not null default '{}'::jsonb;

alter table public.service_products
  drop constraint if exists service_products_price_amount_nonnegative;
alter table public.service_products
  add constraint service_products_price_amount_nonnegative
  check (price_amount is null or price_amount >= 0);

create policy service_products_admin_insert
  on public.service_products for insert to authenticated
  with check (public.has_role((select auth.uid()), array['admin'::public.account_role,'super_admin'::public.account_role]));

create policy service_products_admin_update
  on public.service_products for update to authenticated
  using (public.has_role((select auth.uid()), array['admin'::public.account_role,'super_admin'::public.account_role]))
  with check (public.has_role((select auth.uid()), array['admin'::public.account_role,'super_admin'::public.account_role]));

create policy service_products_admin_delete
  on public.service_products for delete to authenticated
  using (public.has_role((select auth.uid()), array['admin'::public.account_role,'super_admin'::public.account_role]));
