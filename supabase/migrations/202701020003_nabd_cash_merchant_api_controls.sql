alter table public.merchants
  add column if not exists api_enabled boolean not null default false,
  add column if not exists api_environment text not null default 'test',
  add column if not exists api_webhook_url text,
  add column if not exists api_notes text,
  add column if not exists api_enabled_at timestamptz,
  add column if not exists api_enabled_by uuid references auth.users(id);

alter table public.merchants
  drop constraint if exists merchants_api_environment_check;

alter table public.merchants
  add constraint merchants_api_environment_check
  check (api_environment = any (array['test','live']));

alter table public.merchants
  drop constraint if exists merchants_api_webhook_url_https_check;

alter table public.merchants
  add constraint merchants_api_webhook_url_https_check
  check (api_webhook_url is null or api_webhook_url ~ '^https://');
