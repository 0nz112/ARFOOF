create table accounts (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), code text not null, system_key text,
  name_ar text not null, name_en text not null, type text not null check (type in ('asset','liability','equity','income','expense')),
  parent_id uuid, is_active boolean not null default true, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, code), unique (tenant_id, system_key), foreign key (tenant_id, parent_id) references accounts
);
create table accounting_periods (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), starts_on date not null, ends_on date not null,
  closed_at timestamptz, closed_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, starts_on), check (ends_on >= starts_on), foreign key (tenant_id, closed_by) references users
);
-- Entries are posted when inserted and never edited. Corrections are new entries pointing at the one they reverse.
create table journal_entries (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), number bigint not null, entry_date date not null,
  description text not null, source_type text not null, source_id uuid, reverses_entry_id uuid, created_by uuid,
  posting_tx xid8 not null default pg_current_xact_id(), created_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, number), unique (tenant_id, reverses_entry_id),
  foreign key (tenant_id, reverses_entry_id) references journal_entries, foreign key (tenant_id, created_by) references users
);
create index on journal_entries (tenant_id, entry_date);
create index on journal_entries (tenant_id, source_type, source_id);
create table journal_entry_lines (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), entry_id uuid not null, account_id uuid not null, branch_id uuid,
  debit amount not null default 0, credit amount not null default 0, memo text not null default '',
  primary key (tenant_id, id), check ((debit = 0) <> (credit = 0)), foreign key (tenant_id, entry_id) references journal_entries,
  foreign key (tenant_id, account_id) references accounts, foreign key (tenant_id, branch_id) references branches
);
create index on journal_entry_lines (tenant_id, entry_id);
create index on journal_entry_lines (tenant_id, account_id);
create function check_entry_period() returns trigger language plpgsql as $$ begin
  new.posting_tx := pg_current_xact_id();
  if exists (select 1 from accounting_periods where tenant_id = new.tenant_id and closed_at is not null and new.entry_date between starts_on and ends_on)
  then raise exception 'PERIOD_CLOSED' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger check_period before insert on journal_entries for each row execute function check_entry_period();
create function lines_only_while_posting() returns trigger language plpgsql as $$ begin
  if not exists (select 1 from journal_entries where tenant_id = new.tenant_id and id = new.entry_id and posting_tx = pg_current_xact_id())
  then raise exception 'IMMUTABLE_RECORD: this entry is already posted' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger only_while_posting before insert on journal_entry_lines for each row execute function lines_only_while_posting();
create function check_entry_balance() returns trigger language plpgsql as $$
declare d numeric; c numeric; n int;
begin
  select coalesce(sum(debit),0), coalesce(sum(credit),0), count(*) into d, c, n from journal_entry_lines where tenant_id = new.tenant_id and entry_id = new.id;
  if n < 2 or d <> c then raise exception 'UNBALANCED_ENTRY: debits % credits %', d, c using errcode = 'P0001'; end if;
  return null;
end $$;
create constraint trigger entry_balances after insert on journal_entries deferrable initially deferred for each row execute function check_entry_balance();

create table expense_categories (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), name_ar text not null, name_en text not null default '',
  account_id uuid not null, is_active boolean not null default true, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, name_ar), foreign key (tenant_id, account_id) references accounts
);
create table expenses (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), number bigint not null, category_id uuid not null, branch_id uuid,
  amount bigint not null check (amount > 0), spent_on date not null, description text not null default '', shift_id uuid, journal_entry_id uuid not null,
  reversed_by_entry_id uuid, created_by uuid not null, created_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, number), foreign key (tenant_id, category_id) references expense_categories,
  foreign key (tenant_id, branch_id) references branches, foreign key (tenant_id, shift_id) references shifts,
  foreign key (tenant_id, journal_entry_id) references journal_entries, foreign key (tenant_id, reversed_by_entry_id) references journal_entries,
  foreign key (tenant_id, created_by) references users
);

create table restaurant_tables (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), branch_id uuid not null, name text not null,
  seats smallint check (seats > 0), is_active boolean not null default true, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, branch_id, name), foreign key (tenant_id, branch_id) references branches
);
create table kitchen_orders (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), number bigint not null, branch_id uuid not null,
  table_id uuid, sale_id uuid, order_id uuid, status text not null default 'queued' check (status in ('queued','preparing','ready','served','cancelled')),
  notes text not null default '', created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, number), foreign key (tenant_id, branch_id) references branches,
  foreign key (tenant_id, table_id) references restaurant_tables, foreign key (tenant_id, sale_id) references sales, foreign key (tenant_id, order_id) references orders
);
create table kitchen_order_items (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), kitchen_order_id uuid not null, variant_id uuid not null,
  quantity numeric(14,3) not null check (quantity > 0), options jsonb not null default '{}', notes text not null default '',
  primary key (tenant_id, id), foreign key (tenant_id, kitchen_order_id) references kitchen_orders, foreign key (tenant_id, variant_id) references product_variants
);
create table recipes (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), variant_id uuid not null,
  yield_quantity numeric(14,3) not null default 1 check (yield_quantity > 0), is_active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, variant_id), foreign key (tenant_id, variant_id) references product_variants
);
create table recipe_ingredients (
  tenant_id uuid not null references tenants, recipe_id uuid not null, ingredient_variant_id uuid not null,
  quantity numeric(14,3) not null check (quantity > 0),
  primary key (tenant_id, recipe_id, ingredient_variant_id), foreign key (tenant_id, recipe_id) references recipes on delete cascade,
  foreign key (tenant_id, ingredient_variant_id) references product_variants
);

create table qr_codes (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), short_code text not null unique check (length(short_code) >= 10),
  kind text not null check (kind in ('store','pos','product','category','menu','table','whatsapp','review','offer')),
  target_id uuid, target_url text check (target_url ~ '^https://'), design jsonb not null default '{}', is_active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), primary key (tenant_id, id)
);
create table qr_scan_events (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), qr_code_id uuid not null, device_category text,
  created_at timestamptz not null default now(), primary key (tenant_id, id), foreign key (tenant_id, qr_code_id) references qr_codes
);
create table analytics_events (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), kind text not null, session_key bytea not null,
  subject_id uuid, source text, device_category text, occurred_at timestamptz not null default now(), primary key (tenant_id, id)
);
create index on analytics_events using brin (occurred_at);
create table analytics_aggregates (
  tenant_id uuid not null references tenants, day date not null, metric text not null, dimension text not null default '', value bigint not null,
  primary key (tenant_id, day, metric, dimension)
);
create table notifications (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), seq bigint generated always as identity,
  user_id uuid, kind text not null, payload jsonb not null default '{}', read_at timestamptz, created_at timestamptz not null default now(),
  primary key (tenant_id, id), foreign key (tenant_id, user_id) references users
);
create index on notifications (tenant_id, seq);
create table security_alerts (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), kind text not null,
  severity text not null check (severity in ('info','warning','critical')), subject_user_id uuid, details jsonb not null default '{}',
  reviewed_by uuid, reviewed_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), foreign key (tenant_id, subject_user_id) references users, foreign key (tenant_id, reviewed_by) references users
);
