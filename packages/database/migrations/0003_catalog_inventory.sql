-- Every sellable thing is a variant; a simple product has exactly one.
create table categories (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(),
  parent_id uuid, name_ar text not null, name_en text not null default '', slug text not null,
  image_key text, sort integer not null default 0, is_visible boolean not null default true, deleted_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), foreign key (tenant_id, parent_id) references categories, check (parent_id <> id)
);
create unique index on categories (tenant_id, slug) where deleted_at is null;
create table brands (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), name text not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, name)
);
create table suppliers (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), name text not null,
  phone text, address text not null default '', notes text not null default '', is_active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
create table products (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(),
  name_ar text not null, name_en text not null default '', slug text not null,
  description_ar text not null default '', description_en text not null default '',
  category_id uuid, brand_id uuid, supplier_id uuid,
  unit text not null default 'piece' check (unit in ('piece','kg','g','l','ml','m','box','pack')),
  status text not null default 'draft' check (status in ('draft','active','archived')),
  visible_in_pos boolean not null default true, visible_in_store boolean not null default false,
  is_featured boolean not null default false,
  tracks_stock boolean not null default true,
  tracks_batches boolean not null default false, tracks_serials boolean not null default false,
  warranty_months smallint check (warranty_months >= 0),
  attributes jsonb not null default '{}', seo_title text, seo_description text,
  deleted_at timestamptz, created_by uuid,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, category_id) references categories, foreign key (tenant_id, brand_id) references brands,
  foreign key (tenant_id, supplier_id) references suppliers, foreign key (tenant_id, created_by) references users
);
create unique index on products (tenant_id, slug) where deleted_at is null;
create index on products (tenant_id, category_id) where deleted_at is null;
create index products_name_search on products using gin ((name_ar || ' ' || name_en) gin_trgm_ops);
create table product_variants (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), product_id uuid not null,
  sku text not null, options jsonb not null default '{}', title text not null default '',
  selling_price amount not null, discount_price amount, reorder_level quantity not null default 0,
  weight_grams integer check (weight_grams >= 0), is_active boolean not null default true, deleted_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), foreign key (tenant_id, product_id) references products,
  unique nulls not distinct (tenant_id, sku, deleted_at), check (discount_price is null or discount_price < selling_price)
);
create index on product_variants (tenant_id, product_id);
create table product_images (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), product_id uuid not null, variant_id uuid,
  object_key text not null unique, width integer, height integer, bytes bigint not null check (bytes > 0),
  alt_ar text not null default '', alt_en text not null default '', sort integer not null default 0, deleted_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), foreign key (tenant_id, product_id) references products, foreign key (tenant_id, variant_id) references product_variants,
  -- Object paths always live under the owning tenant's prefix.
  check (object_key like 'tenants/' || tenant_id::text || '/%')
);
create table product_barcodes (
  tenant_id uuid not null references tenants, code text not null check (length(code) between 4 and 80), variant_id uuid not null,
  symbology text not null check (symbology in ('ean13','ean8','upca','upce','code128','code39','qr')),
  is_internal boolean not null default false, created_at timestamptz not null default now(),
  primary key (tenant_id, code), foreign key (tenant_id, variant_id) references product_variants
);
create index on product_barcodes (tenant_id, variant_id);

create table warehouses (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), branch_id uuid not null, name text not null,
  is_default boolean not null default false, serves_storefront boolean not null default false, is_active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, name), foreign key (tenant_id, branch_id) references branches
);
create table product_batches (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), variant_id uuid not null,
  batch_number text not null, expires_on date, created_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, variant_id, batch_number), foreign key (tenant_id, variant_id) references product_variants
);
create table serial_numbers (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), variant_id uuid not null, warehouse_id uuid,
  serial text not null, kind text not null default 'serial' check (kind in ('serial','imei')),
  status text not null default 'in_stock' check (status in ('in_stock','sold','returned','damaged')), warranty_ends_on date,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, serial),
  foreign key (tenant_id, variant_id) references product_variants, foreign key (tenant_id, warehouse_id) references warehouses
);

-- Balances. Applications can read this table but never write it: only the ledger triggers below do.
create table inventory (
  tenant_id uuid not null references tenants, warehouse_id uuid not null, variant_id uuid not null,
  on_hand numeric(14,3) not null default 0, reserved quantity not null default 0,
  stock_value signed_amount not null default 0, -- total cost of on_hand; weighted average = stock_value / on_hand
  updated_at timestamptz not null default now(),
  primary key (tenant_id, warehouse_id, variant_id),
  foreign key (tenant_id, warehouse_id) references warehouses, foreign key (tenant_id, variant_id) references product_variants
);
create table inventory_movements (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(),
  warehouse_id uuid not null, variant_id uuid not null, batch_id uuid,
  kind text not null check (kind in ('receipt','sale','sale_return','online_sale','online_return','supplier_return','adjustment','transfer_in','transfer_out','count','damage','expiry','consumption')),
  quantity numeric(14,3) not null check (quantity <> 0), -- positive: in, negative: out
  value_delta signed_amount, -- required for stock coming in; computed at weighted average for stock going out
  on_hand_after numeric(14,3), value_after signed_amount,
  source_type text not null, source_id uuid not null, reason text, override_approval_id uuid, created_by uuid,
  created_at timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, warehouse_id) references warehouses, foreign key (tenant_id, variant_id) references product_variants,
  foreign key (tenant_id, batch_id) references product_batches, foreign key (tenant_id, created_by) references users,
  foreign key (tenant_id, override_approval_id) references approval_requests
);
create index on inventory_movements (tenant_id, variant_id, created_at desc);
create index on inventory_movements (tenant_id, source_type, source_id);
create table stock_reservations (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(),
  warehouse_id uuid not null, variant_id uuid not null, order_id uuid not null,
  quantity numeric(14,3) not null check (quantity > 0),
  status text not null default 'active' check (status in ('active','consumed','released','expired')),
  expires_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id),
  foreign key (tenant_id, warehouse_id) references warehouses, foreign key (tenant_id, variant_id) references product_variants
);
create unique index one_active_reservation on stock_reservations (tenant_id, order_id, warehouse_id, variant_id) where status = 'active';
create index on stock_reservations (expires_at) where status = 'active';

create function lock_inventory(t uuid, w uuid, v uuid) returns inventory language plpgsql security definer set search_path = public, pg_temp as $$
declare r inventory;
begin
  insert into inventory (tenant_id, warehouse_id, variant_id) values (t, w, v) on conflict do nothing;
  select * into r from inventory where tenant_id = t and warehouse_id = w and variant_id = v for update;
  return r;
end $$;

create function apply_inventory_movement() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare s inventory; remaining numeric; approved boolean;
begin
  if new.tenant_id is distinct from current_tenant_id() then raise exception 'TENANT_MISMATCH' using errcode = '42501'; end if;
  s := lock_inventory(new.tenant_id, new.warehouse_id, new.variant_id);
  remaining := s.on_hand + new.quantity;
  if new.quantity > 0 then
    if new.value_delta is null or new.value_delta < 0 then raise exception 'COST_REQUIRED: stock coming in needs its cost'; end if;
  else
    if remaining < s.reserved then
      select exists (select 1 from approval_requests where tenant_id = new.tenant_id and id = new.override_approval_id
                     and status = 'approved' and operation = 'inventory.negative' and expires_at > now()) into approved;
      if not approved then raise exception 'INSUFFICIENT_STOCK' using errcode = 'P0001'; end if;
    end if;
    -- The last unit out takes the whole remaining value, so no rounding residue is left behind.
    new.value_delta := case when s.on_hand <= 0 then 0
                            when remaining <= 0 then -s.stock_value
                            else round(s.stock_value * new.quantity / s.on_hand) end;
  end if;
  update inventory set on_hand = remaining, stock_value = stock_value + new.value_delta, updated_at = now()
   where tenant_id = new.tenant_id and warehouse_id = new.warehouse_id and variant_id = new.variant_id;
  new.on_hand_after := remaining;
  new.value_after := s.stock_value + new.value_delta;
  return new;
end $$;
create trigger apply_movement before insert on inventory_movements for each row execute function apply_inventory_movement();

create function apply_stock_reservation() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare s inventory;
begin
  if new.tenant_id is distinct from current_tenant_id() then raise exception 'TENANT_MISMATCH' using errcode = '42501'; end if;
  if tg_op = 'UPDATE' then
    if (new.warehouse_id, new.variant_id, new.order_id, new.quantity) is distinct from (old.warehouse_id, old.variant_id, old.order_id, old.quantity)
       or (old.status <> 'active' and new.status <> old.status) then
      raise exception 'IMMUTABLE_RECORD: release the reservation and create a new one';
    end if;
    if old.status = 'active' and new.status <> 'active' then
      s := lock_inventory(new.tenant_id, new.warehouse_id, new.variant_id);
      update inventory set reserved = reserved - new.quantity, updated_at = now()
       where tenant_id = new.tenant_id and warehouse_id = new.warehouse_id and variant_id = new.variant_id;
    end if;
    return new;
  end if;
  if new.status <> 'active' then raise exception 'a new reservation must be active'; end if;
  s := lock_inventory(new.tenant_id, new.warehouse_id, new.variant_id);
  if s.on_hand - s.reserved < new.quantity then raise exception 'INSUFFICIENT_STOCK' using errcode = 'P0001'; end if;
  update inventory set reserved = reserved + new.quantity, updated_at = now()
   where tenant_id = new.tenant_id and warehouse_id = new.warehouse_id and variant_id = new.variant_id;
  return new;
end $$;
create trigger apply_reservation before insert or update on stock_reservations for each row execute function apply_stock_reservation();

create table stock_transfers (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), number bigint not null,
  from_warehouse_id uuid not null, to_warehouse_id uuid not null,
  status text not null default 'draft' check (status in ('draft','sent','received','cancelled')), notes text not null default '',
  created_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, number), check (from_warehouse_id <> to_warehouse_id),
  foreign key (tenant_id, from_warehouse_id) references warehouses, foreign key (tenant_id, to_warehouse_id) references warehouses,
  foreign key (tenant_id, created_by) references users
);
create table stock_transfer_items (
  tenant_id uuid not null references tenants, transfer_id uuid not null, variant_id uuid not null,
  quantity numeric(14,3) not null check (quantity > 0), received_quantity quantity,
  primary key (tenant_id, transfer_id, variant_id),
  foreign key (tenant_id, transfer_id) references stock_transfers, foreign key (tenant_id, variant_id) references product_variants
);
create table stock_counts (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), number bigint not null, warehouse_id uuid not null,
  status text not null default 'open' check (status in ('open','posted','cancelled')), created_by uuid not null, posted_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, number),
  foreign key (tenant_id, warehouse_id) references warehouses, foreign key (tenant_id, created_by) references users
);
create table stock_count_items (
  tenant_id uuid not null references tenants, count_id uuid not null, variant_id uuid not null,
  expected numeric(14,3) not null, counted quantity,
  primary key (tenant_id, count_id, variant_id),
  foreign key (tenant_id, count_id) references stock_counts, foreign key (tenant_id, variant_id) references product_variants
);
create table purchases (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), number bigint not null,
  supplier_id uuid not null, warehouse_id uuid not null, supplier_reference text,
  status text not null default 'draft' check (status in ('draft','ordered','received','cancelled')),
  subtotal amount not null default 0, discount amount not null default 0, total amount not null default 0, paid amount not null default 0,
  received_at timestamptz, created_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, number), check (total = subtotal - discount),
  foreign key (tenant_id, supplier_id) references suppliers, foreign key (tenant_id, warehouse_id) references warehouses,
  foreign key (tenant_id, created_by) references users
);
create table purchase_items (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), purchase_id uuid not null, variant_id uuid not null, batch_id uuid,
  quantity numeric(14,3) not null check (quantity > 0), line_cost amount not null,
  primary key (tenant_id, id), foreign key (tenant_id, purchase_id) references purchases,
  foreign key (tenant_id, variant_id) references product_variants, foreign key (tenant_id, batch_id) references product_batches
);
