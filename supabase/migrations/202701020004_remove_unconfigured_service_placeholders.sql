-- Remove only disabled, unlinked placeholder services with no products or orders.
-- Operational service history is preserved; any service referenced by an order remains.
delete from public.service_catalog s
where s.enabled = false
  and s.provider_id is null
  and not exists (
    select 1 from public.service_products p where p.service_id = s.id
  )
  and not exists (
    select 1 from public.service_orders o where o.service_id = s.id
  );
