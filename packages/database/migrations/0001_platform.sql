-- Foundation: helpers, reference data, tenants, plans, subscriptions, domains.
-- Every tenant-owned table uses PRIMARY KEY (tenant_id, id). Foreign keys carry
-- tenant_id too, so PostgreSQL itself refuses a reference into another tenant.

-- Money is stored as whole minor units of the currency (IQD: 1 = 1 dinar).
create domain amount as bigint check (value >= 0);
create domain signed_amount as bigint;
-- Quantities allow three decimals for goods sold by weight.
create domain quantity as numeric(14,3) check (value >= 0);

create function current_tenant_id() returns uuid language sql stable parallel safe as
$$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;

create function set_updated_at() returns trigger language plpgsql as
$$ begin new.updated_at := now(); return new; end $$;

create function forbid_change() returns trigger language plpgsql as
$$ begin
  raise exception 'IMMUTABLE_RECORD: % rows cannot be changed; post a correction instead', tg_table_name
    using errcode = 'P0001';
end $$;

create table currencies (
  code text primary key check (code ~ '^[A-Z]{3}$'),
  minor_digits smallint not null check (minor_digits between 0 and 4),
  name_ar text not null,
  name_en text not null
);
-- ISO lists three decimals for IQD, but fils no longer circulate; prices are whole dinars.
insert into currencies values ('IQD', 0, 'دينار عراقي', 'Iraqi dinar'), ('USD', 2, 'دولار أمريكي', 'US dollar');

create table governorates (
  code text primary key,
  name_ar text not null,
  name_en text not null,
  sort smallint not null
);
insert into governorates (code, name_ar, name_en, sort) values
 ('baghdad','بغداد','Baghdad',1),('basra','البصرة','Basra',2),('nineveh','نينوى','Nineveh',3),
 ('erbil','أربيل','Erbil',4),('sulaymaniyah','السليمانية','Sulaymaniyah',5),('duhok','دهوك','Duhok',6),
 ('halabja','حلبجة','Halabja',7),('kirkuk','كركوك','Kirkuk',8),('anbar','الأنبار','Al Anbar',9),
 ('babil','بابل','Babil',10),('karbala','كربلاء','Karbala',11),('najaf','النجف','Najaf',12),
 ('diyala','ديالى','Diyala',13),('wasit','واسط','Wasit',14),('saladin','صلاح الدين','Saladin',15),
 ('qadisiyyah','القادسية','Al-Qadisiyyah',16),('maysan','ميسان','Maysan',17),('dhi_qar','ذي قار','Dhi Qar',18),
 ('muthanna','المثنى','Al Muthanna',19);

create table platform_admins (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(email)),
  full_name text not null,
  password_hash text not null,
  role text not null default 'support' check (role in ('super_admin','billing','support')),
  status text not null default 'active' check (status in ('active','disabled')),
  must_change_password boolean not null default false,
  mfa_secret_encrypted text,
  mfa_enabled_at timestamptz,
  mfa_last_step bigint,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (email)
);
create table platform_recovery_codes (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references platform_admins on delete cascade,
  code_hash bytea not null unique,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create table platform_sessions (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references platform_admins,
  token_hash bytea not null unique,
  mfa_verified_at timestamptz,
  ip inet,
  user_agent text,
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index on platform_sessions (admin_id) where revoked_at is null;

create table tenants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]([a-z0-9-]{1,38})[a-z0-9]$' and slug !~ '^pos-'),
  name text not null check (length(trim(name)) between 2 and 120),
  -- Administrative state only. Trial/expiring/expired come from the subscription dates.
  status text not null default 'pending' check (status in ('pending','active','suspended','archived')),
  category text check (category in ('fashion','cosmetics','restaurant','cafe','accessories','technology','general')),
  provisioned_at timestamptz,
  onboarded_at timestamptz,
  suspended_reason text,
  internal_notes text,
  created_by uuid references platform_admins,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create function freeze_tenant_id() returns trigger language plpgsql as
$$ begin
  if new.id <> old.id then raise exception 'IMMUTABLE_RECORD: tenant id is permanent'; end if;
  return new;
end $$;
create trigger tenant_id_is_permanent before update on tenants for each row execute function freeze_tenant_id();

create table subscription_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9_]{2,40}$'),
  name_ar text not null,
  name_en text not null,
  currency text not null default 'IQD' references currencies,
  monthly_price amount not null,
  annual_price amount not null,
  trial_days smallint not null default 0 check (trial_days between 0 and 365),
  grace_days smallint not null default 0 check (grace_days between 0 and 90),
  -- NULL means unlimited.
  max_products integer check (max_products >= 0),
  max_employees integer check (max_employees >= 0),
  max_branches integer check (max_branches >= 1),
  max_storage_mb integer check (max_storage_mb >= 0),
  custom_domain boolean not null default false,
  support_level text not null default 'standard' check (support_level in ('standard','priority','dedicated')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table feature_flags (
  key text primary key check (key ~ '^[a-z0-9_.]{2,60}$'),
  description text not null,
  default_enabled boolean not null default false
);

create table subscriptions (
  tenant_id uuid not null references tenants,
  id uuid not null default gen_random_uuid(),
  plan_id uuid not null references subscription_plans,
  is_current boolean not null default true,
  billing_cycle text not null check (billing_cycle in ('trial','monthly','annual')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  grace_days smallint not null default 0 check (grace_days between 0 and 90),
  discount_amount amount not null default 0,
  -- Per-merchant overrides; NULL falls back to the plan.
  max_products integer, max_employees integer, max_branches integer, max_storage_mb integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id),
  check (ends_at > starts_at)
);
create unique index one_current_subscription on subscriptions (tenant_id) where is_current;
create index on subscriptions (ends_at) where is_current;

create table subscription_payments (
  tenant_id uuid not null references tenants,
  id uuid not null default gen_random_uuid(),
  subscription_id uuid not null,
  amount amount not null,
  currency text not null references currencies,
  method text not null check (method in ('cash','bank_transfer','mobile_wallet','other')),
  reference text,
  period_start timestamptz not null,
  period_end timestamptz not null,
  idempotency_key uuid not null unique,
  recorded_by uuid not null references platform_admins,
  paid_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, subscription_id) references subscriptions
);

create table tenant_features (
  tenant_id uuid not null references tenants,
  feature_key text not null references feature_flags,
  enabled boolean not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, feature_key)
);
create table usage_records (
  tenant_id uuid not null references tenants,
  metric text not null,
  day date not null,
  value bigint not null default 0,
  is_estimate boolean not null default false,
  primary key (tenant_id, metric, day)
);
create table domains (
  tenant_id uuid not null references tenants,
  id uuid not null default gen_random_uuid(),
  hostname text not null unique check (hostname = lower(hostname) and hostname ~ '^[a-z0-9.-]{4,253}$'),
  surface text not null check (surface in ('storefront','pos')),
  is_default boolean not null default false,
  is_primary boolean not null default false,
  verification_token text not null default encode(sha256(gen_random_uuid()::text::bytea), 'hex'),
  verified_at timestamptz,
  certificate_status text not null default 'pending' check (certificate_status in ('pending','issued','failed','managed')),
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
create unique index one_primary_domain on domains (tenant_id, surface) where is_primary;

create table platform_notifications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references tenants,
  kind text not null,
  title_ar text not null, title_en text not null,
  body_ar text not null, body_en text not null,
  created_by uuid references platform_admins,
  created_at timestamptz not null default now()
);
create table themes (
  key text primary key,
  category text not null check (category in ('fashion','cosmetics','restaurant','cafe','accessories','technology','general')),
  name_ar text not null, name_en text not null,
  description_ar text not null, description_en text not null,
  version integer not null default 1,
  is_available boolean not null default false
);
create table backup_records (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('database','objects','configuration')),
  status text not null check (status in ('running','succeeded','failed')),
  location text, size_bytes bigint, checksum text, error text,
  restore_verified_at timestamptz,
  started_at timestamptz not null default now(), finished_at timestamptz
);
create table restore_jobs (
  id uuid primary key default gen_random_uuid(),
  backup_id uuid not null references backup_records,
  tenant_id uuid references tenants,
  target text not null check (target in ('isolated','tenant')),
  status text not null check (status in ('requested','running','succeeded','failed')),
  requested_by uuid references platform_admins,
  error text,
  created_at timestamptz not null default now(), finished_at timestamptz
);
