create table stores (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(),
  theme_key text references themes, is_published boolean not null default false, published_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id)
);
create table theme_settings (
  tenant_id uuid not null references tenants, theme_key text not null references themes, version integer not null default 1,
  settings jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, theme_key)
);
create table customers (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), full_name text not null,
  phone text check (phone ~ '^\+[1-9][0-9]{7,14}$'), phone_alt text, email text, notes text not null default '',
  reminder_consent_at timestamptz, reminder_opt_out_at timestamptz, deleted_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
create unique index on customers (tenant_id, phone) where deleted_at is null;
create table delivery_zones (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(),
  governorate text not null references governorates, city text not null default '', district text not null default '',
  estimated_days text not null default '', is_active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, governorate, city, district)
);
create table delivery_fee_rules (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), zone_id uuid not null,
  fee amount not null, min_order amount not null default 0, free_from amount,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), foreign key (tenant_id, zone_id) references delivery_zones on delete cascade
);
create table customer_addresses (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), customer_id uuid not null,
  governorate text not null references governorates, city text not null, district text not null default '', street text not null default '',
  landmark text not null default '', details text not null default '', created_at timestamptz not null default now(),
  primary key (tenant_id, id), foreign key (tenant_id, customer_id) references customers
);
create table carts (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), token_hash bytea not null unique,
  customer_id uuid, phone text, reminder_consent_at timestamptz,
  status text not null default 'active' check (status in ('active','abandoned','recovered','converted','expired')),
  last_activity_at timestamptz not null default now(), expires_at timestamptz not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), foreign key (tenant_id, customer_id) references customers
);
create index on carts (tenant_id, status, last_activity_at);
create table cart_items (
  tenant_id uuid not null references tenants, cart_id uuid not null, variant_id uuid not null,
  quantity numeric(14,3) not null check (quantity > 0), options jsonb not null default '{}',
  primary key (tenant_id, cart_id, variant_id, options),
  foreign key (tenant_id, cart_id) references carts on delete cascade, foreign key (tenant_id, variant_id) references product_variants
);
create table cart_recovery_events (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), cart_id uuid not null,
  kind text not null check (kind in ('abandoned','reminder_shared','link_opened','restored','converted','opted_out')),
  actor_id uuid, created_at timestamptz not null default now(),
  primary key (tenant_id, id), foreign key (tenant_id, cart_id) references carts, foreign key (tenant_id, actor_id) references users
);
-- Cash on delivery only: there is deliberately no payment-method column.
create table orders (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), number bigint not null,
  tracking_token_hash bytea not null unique, customer_id uuid not null, cart_id uuid, warehouse_id uuid not null,
  status text not null default 'new' check (status in ('new','pending_confirmation','confirmed','preparing','out_for_delivery','delivered','cancelled','failed_delivery','returned')),
  payment_status text not null default 'uncollected' check (payment_status in ('uncollected','partially_collected','collected','refunded')),
  currency text not null references currencies,
  subtotal amount not null, discount amount not null default 0, delivery_fee amount not null, total amount not null,
  customer_name text not null, phone text not null, phone_alt text,
  governorate text not null references governorates, city text not null, district text not null default '', street text not null default '',
  landmark text not null default '', address_details text not null default '', customer_notes text not null default '', internal_notes text not null default '',
  delivery_contact_name text, delivery_contact_phone text, cancellation_reason text,
  idempotency_key uuid not null, placed_at timestamptz not null default now(), delivered_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, number), unique (tenant_id, idempotency_key),
  check (discount <= subtotal), check (total = subtotal - discount + delivery_fee),
  check (status <> 'cancelled' or cancellation_reason is not null),
  foreign key (tenant_id, customer_id) references customers, foreign key (tenant_id, cart_id) references carts,
  foreign key (tenant_id, warehouse_id) references warehouses
);
create index on orders (tenant_id, status, placed_at desc);
create table order_items (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), order_id uuid not null, variant_id uuid not null,
  product_name text not null, variant_title text not null default '', sku text not null, options jsonb not null default '{}',
  quantity numeric(14,3) not null check (quantity > 0), unit_price amount not null, discount amount not null default 0, line_total amount not null,
  primary key (tenant_id, id), foreign key (tenant_id, order_id) references orders, foreign key (tenant_id, variant_id) references product_variants,
  check (line_total = round(unit_price * quantity) - discount)
);
alter table stock_reservations add foreign key (tenant_id, order_id) references orders;
create table order_status_history (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), order_id uuid not null,
  from_status text, to_status text not null, note text, changed_by uuid, created_at timestamptz not null default now(),
  primary key (tenant_id, id), foreign key (tenant_id, order_id) references orders, foreign key (tenant_id, changed_by) references users
);
create table order_payments (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), order_id uuid not null,
  kind text not null check (kind in ('collection','refund')), amount bigint not null check (amount > 0),
  recorded_by uuid not null, idempotency_key uuid not null, created_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, idempotency_key),
  foreign key (tenant_id, order_id) references orders, foreign key (tenant_id, recorded_by) references users
);

create table cash_registers (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), branch_id uuid not null, warehouse_id uuid not null,
  name text not null, is_active boolean not null default true, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, branch_id, name),
  foreign key (tenant_id, branch_id) references branches, foreign key (tenant_id, warehouse_id) references warehouses
);
create table shifts (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), register_id uuid not null, user_id uuid not null,
  status text not null default 'open' check (status in ('open','closed')),
  opening_cash amount not null, opened_at timestamptz not null default now(), opening_notes text not null default '',
  expected_cash signed_amount, counted_cash amount, denominations jsonb, closing_notes text,
  cash_difference bigint generated always as (counted_cash - expected_cash) stored,
  closed_at timestamptz, closed_by uuid, approval_id uuid,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id),
  check ((status = 'open') = (closed_at is null)),
  check (status = 'open' or (expected_cash is not null and counted_cash is not null and closed_by is not null)),
  foreign key (tenant_id, register_id) references cash_registers, foreign key (tenant_id, user_id) references users,
  foreign key (tenant_id, closed_by) references users, foreign key (tenant_id, approval_id) references approval_requests
);
create unique index one_open_shift_per_register on shifts (tenant_id, register_id) where status = 'open';
create function protect_closed_shift() returns trigger language plpgsql as $$ begin
  if old.status = 'closed' then raise exception 'IMMUTABLE_RECORD: this shift is closed' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger protect_closed before update on shifts for each row execute function protect_closed_shift();
create table sales (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), number bigint not null,
  branch_id uuid not null, register_id uuid not null, shift_id uuid, cashier_id uuid not null, customer_id uuid,
  service text not null default 'retail' check (service in ('retail','dine_in','takeaway')), currency text not null references currencies,
  subtotal amount not null, line_discount amount not null default 0, invoice_discount amount not null default 0,
  tax amount not null default 0, rounding signed_amount not null default 0, total amount not null,
  cash_received amount not null, change_given amount not null, approval_id uuid,
  receipt_token_hash bytea not null unique, idempotency_key uuid not null,
  sold_at timestamptz not null default now(), created_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, number), unique (tenant_id, idempotency_key),
  check (total = subtotal - line_discount - invoice_discount + tax + rounding), check (cash_received - change_given = total),
  foreign key (tenant_id, branch_id) references branches, foreign key (tenant_id, register_id) references cash_registers,
  foreign key (tenant_id, shift_id) references shifts, foreign key (tenant_id, cashier_id) references users,
  foreign key (tenant_id, customer_id) references customers, foreign key (tenant_id, approval_id) references approval_requests
);
create index on sales (tenant_id, sold_at desc);
create table sale_items (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), sale_id uuid not null, variant_id uuid not null, serial_id uuid,
  product_name text not null, variant_title text not null default '', sku text not null, options jsonb not null default '{}',
  quantity numeric(14,3) not null check (quantity > 0), unit_price amount not null, discount amount not null default 0,
  line_total amount not null, cost amount not null,
  primary key (tenant_id, id), foreign key (tenant_id, sale_id) references sales, foreign key (tenant_id, variant_id) references product_variants,
  foreign key (tenant_id, serial_id) references serial_numbers, check (line_total = round(unit_price * quantity) - discount)
);
create table suspended_sales (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), register_id uuid not null, user_id uuid not null,
  label text not null default '', cart jsonb not null, resumed_at timestamptz, cancelled_at timestamptz, created_at timestamptz not null default now(),
  primary key (tenant_id, id), foreign key (tenant_id, register_id) references cash_registers, foreign key (tenant_id, user_id) references users
);
create table returns (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), number bigint not null,
  sale_id uuid, order_id uuid, shift_id uuid, reason text not null, refund_total amount not null,
  processed_by uuid not null, approval_id uuid, idempotency_key uuid not null, created_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, number), unique (tenant_id, idempotency_key), check (num_nonnulls(sale_id, order_id) = 1),
  foreign key (tenant_id, sale_id) references sales, foreign key (tenant_id, order_id) references orders, foreign key (tenant_id, shift_id) references shifts,
  foreign key (tenant_id, processed_by) references users, foreign key (tenant_id, approval_id) references approval_requests
);
create table return_items (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), return_id uuid not null,
  sale_item_id uuid, order_item_id uuid, quantity numeric(14,3) not null check (quantity > 0), refund amount not null, cost amount not null,
  restock boolean not null default true,
  primary key (tenant_id, id), check (num_nonnulls(sale_item_id, order_item_id) = 1), foreign key (tenant_id, return_id) references returns,
  foreign key (tenant_id, sale_item_id) references sale_items, foreign key (tenant_id, order_item_id) references order_items
);
create table cash_movements (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), shift_id uuid not null,
  kind text not null check (kind in ('sale','refund','deposit','withdrawal','expense')), amount bigint not null check (amount > 0),
  source_type text, source_id uuid, note text not null default '', approval_id uuid, created_by uuid not null, created_at timestamptz not null default now(),
  primary key (tenant_id, id), foreign key (tenant_id, shift_id) references shifts, foreign key (tenant_id, created_by) references users,
  foreign key (tenant_id, approval_id) references approval_requests
);
create index on cash_movements (tenant_id, shift_id);
create function require_open_shift_for_cash() returns trigger language plpgsql as $$ begin
  perform 1 from shifts where tenant_id = new.tenant_id and id = new.shift_id and status = 'open' for share;
  if not found then raise exception 'SHIFT_CLOSED' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger require_open_shift before insert on cash_movements for each row execute function require_open_shift_for_cash();
create table receipt_print_events (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), sale_id uuid, order_id uuid,
  is_reprint boolean not null, printed_by uuid not null, created_at timestamptz not null default now(),
  primary key (tenant_id, id), check (num_nonnulls(sale_id, order_id) = 1), foreign key (tenant_id, sale_id) references sales,
  foreign key (tenant_id, order_id) references orders, foreign key (tenant_id, printed_by) references users
);
