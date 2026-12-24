create table permissions (
  key text primary key check (key ~ '^[a-z_]+\.[a-z_]+$'),
  is_sensitive boolean not null default false
);
create table tenant_settings (
  tenant_id uuid primary key references tenants,
  name_ar text not null, name_en text not null default '',
  description text not null default '',
  phone text, whatsapp text, email text,
  governorate text references governorates, address text not null default '',
  currency text not null default 'IQD' references currencies,
  timezone text not null default 'Asia/Baghdad',
  default_locale text not null default 'ar' check (default_locale in ('ar','en')),
  brand_primary text check (brand_primary ~ '^#[0-9a-fA-F]{6}$'),
  logo_key text,
  social_links jsonb not null default '{}', business_hours jsonb not null default '{}',
  return_policy text not null default '',
  cash_rounding amount not null default 250,
  require_open_shift boolean not null default true,
  blind_cash_count boolean not null default true,
  max_employee_discount_bp integer not null default 1000 check (max_employee_discount_bp between 0 and 10000),
  allow_below_cost boolean not null default false,
  version integer not null default 1,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table branches (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(),
  name text not null, phone text, governorate text references governorates, address text not null default '',
  is_active boolean not null default true, is_default boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, name)
);
create unique index one_default_branch on branches (tenant_id) where is_default;

create table users (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(),
  username text not null check (username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
  full_name text not null check (length(trim(full_name)) between 2 and 120),
  email text, phone text,
  password_hash text not null,
  must_change_password boolean not null default true,
  is_owner boolean not null default false,
  status text not null default 'active' check (status in ('active','disabled')),
  locale text check (locale in ('ar','en')),
  approval_pin_hash text,
  last_login_at timestamptz, last_activity_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, username)
);
create unique index one_owner_per_tenant on users (tenant_id) where is_owner;

create table roles (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(),
  system_key text, name_ar text not null, name_en text not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, system_key), unique (tenant_id, name_ar)
);
create table role_permissions (
  tenant_id uuid not null references tenants, role_id uuid not null,
  permission_key text not null references permissions,
  primary key (tenant_id, role_id, permission_key),
  foreign key (tenant_id, role_id) references roles on delete cascade
);
create table user_roles (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(),
  user_id uuid not null, role_id uuid not null,
  branch_id uuid, -- NULL: every branch
  primary key (tenant_id, id),
  unique nulls not distinct (tenant_id, user_id, role_id, branch_id),
  foreign key (tenant_id, user_id) references users,
  foreign key (tenant_id, role_id) references roles,
  foreign key (tenant_id, branch_id) references branches
);
create table devices (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(),
  name text not null, kind text not null check (kind in ('browser','pos_pwa')),
  revoked_at timestamptz, offline_lease_expires_at timestamptz, last_seen_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
create table sessions (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(),
  user_id uuid not null, device_id uuid,
  token_hash bytea not null unique,
  ip inet, user_agent text,
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null, revoked_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, user_id) references users,
  foreign key (tenant_id, device_id) references devices
);
create index on sessions (tenant_id, user_id) where revoked_at is null;

create table audit_logs (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(),
  seq bigint not null, -- set by trigger
  actor_type text not null check (actor_type in ('user','platform_admin','system')),
  actor_id uuid, actor_role text,
  action text not null, entity_type text not null, entity_id text,
  before jsonb, after jsonb, reason text, approval_id uuid,
  request_id text, session_id uuid, ip inet,
  occurred_at timestamptz not null default now(),
  prev_hash bytea, hash bytea not null,
  primary key (tenant_id, id), unique (tenant_id, seq)
);
create index on audit_logs (tenant_id, occurred_at desc);
create table platform_audit_logs (
  id bigint generated always as identity primary key,
  admin_id uuid references platform_admins, tenant_id uuid references tenants,
  action text not null, entity_type text not null, entity_id text,
  before jsonb, after jsonb, reason text, request_id text, ip inet,
  occurred_at timestamptz not null default now()
);
create index on platform_audit_logs (tenant_id, occurred_at desc);

-- Tamper evidence: each entry hashes its own content plus the previous entry's hash.
create function audit_entry_hash(e audit_logs) returns bytea language sql immutable as $$
  select sha256(convert_to(jsonb_build_array(
    encode(e.prev_hash,'hex'), e.tenant_id, e.id, e.seq, e.actor_type, e.actor_id, e.actor_role, e.action,
    e.entity_type, e.entity_id, e.before, e.after, e.reason, e.approval_id, e.request_id, e.session_id,
    host(e.ip), extract(epoch from e.occurred_at))::text, 'UTF8'))
$$;
create function chain_audit_entry() returns trigger language plpgsql as $$
declare last record;
begin
  perform pg_advisory_xact_lock(hashtextextended('audit:' || new.tenant_id, 0));
  select seq, hash into last from audit_logs where tenant_id = new.tenant_id order by seq desc limit 1;
  new.seq := coalesce(last.seq, 0) + 1;
  new.prev_hash := last.hash;
  new.occurred_at := clock_timestamp();
  new.hash := audit_entry_hash(new);
  return new;
end $$;
create trigger chain before insert on audit_logs for each row execute function chain_audit_entry();
-- Returns the first broken sequence number, or NULL when the chain is intact.
create function first_broken_audit_seq() returns bigint language sql stable as $$
  select min(seq) from (
    select seq, hash, audit_entry_hash(a) as expected, prev_hash,
           lag(hash) over (order by seq) as actual_prev, lag(seq) over (order by seq) as prev_seq
    from audit_logs a where tenant_id = current_tenant_id()) c
  where hash is distinct from expected or prev_hash is distinct from actual_prev or seq <> coalesce(prev_seq, 0) + 1
$$;

create table approval_requests (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(),
  requested_by uuid not null, operation text not null, details jsonb not null, amount amount, reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','used','expired')),
  decided_by uuid, decided_at timestamptz, expires_at timestamptz not null,
  result jsonb, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, requested_by) references users, foreign key (tenant_id, decided_by) references users,
  check (decided_by is null or decided_by <> requested_by)
);
create table idempotency_keys (
  tenant_id uuid not null references tenants, scope text not null, key uuid not null,
  request_hash bytea not null, response jsonb, created_at timestamptz not null default now(),
  primary key (tenant_id, scope, key)
);
create table document_counters (
  tenant_id uuid not null references tenants, kind text not null, last_value bigint not null default 0,
  primary key (tenant_id, kind)
);
create function next_document_number(p_kind text) returns bigint language sql as $$
  insert into document_counters as c (tenant_id, kind, last_value) values (current_tenant_id(), p_kind, 1)
  on conflict (tenant_id, kind) do update set last_value = c.last_value + 1 returning last_value
$$;
