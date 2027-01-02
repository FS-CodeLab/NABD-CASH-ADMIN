alter table public.payment_providers
  add column if not exists configuration_status text not null default 'draft',
  add column if not exists last_config_checked_at timestamptz;

alter table public.payment_providers
  drop constraint if exists payment_providers_configuration_status_check;

alter table public.payment_providers
  add constraint payment_providers_configuration_status_check
  check (configuration_status = any (array[
    'draft','incomplete','configured','adapter_pending','sandbox_verified','production_approved'
  ]));
