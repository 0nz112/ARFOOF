-- Each trade works differently. A shop has a look, a set of tools, and the records those tools need.
alter table tenant_settings add column look text not null default 'pulse' check (look in ('pulse','olive','orbit','neon','glass')),
  add column tools jsonb not null default '[]' check (jsonb_typeof(tools) = 'array');
-- Store designs that follow a look suit every trade.
alter table themes drop constraint themes_category_check;
alter table themes add check (category in ('fashion','cosmetics','restaurant','cafe','accessories','technology','general','any'));

-- Add-ons: extra cheese, no onions. One group can serve many products; prices are read here, never from a screen.
create table addon_groups (
  tenant_id uuid not null references tenants, id uuid not null default gen_random_uuid(), name_ar text not null, name_en text not null default '',
  min_choices smallint not null default 0 check (min_choices >= 0), max_choices smallint not null default 1 check (max_choices between 1 and 30),
  choices jsonb not null default '[]' check (jsonb_typeof(choices) = 'array'), sort integer not null default 0, deleted_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (tenant_id, id), check (min_choices <= max_choices)
);
create table product_addon_groups (
  tenant_id uuid not null references tenants, product_id uuid not null, group_id uuid not null, sort integer not null default 0,
  primary key (tenant_id, product_id, group_id),
  foreign key (tenant_id, product_id) references products, foreign key (tenant_id, group_id) references addon_groups
);
do $$ declare t text; begin
  foreach t in array array['addon_groups','product_addon_groups'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant_isolation on %I using (tenant_id = current_tenant_id()) with check (tenant_id = current_tenant_id())', t);
    execute format('grant select, insert, update on %I to app_tenant', t);
  end loop;
end $$;
create trigger touch_updated_at before update on addon_groups for each row execute function set_updated_at();
grant delete on product_addon_groups to app_tenant;

-- An open bill on a table is a held sale that knows its table and what the kitchen already has.
alter table suspended_sales add column table_id uuid, add column version integer not null default 1, add column sent jsonb not null default '[]',
  add foreign key (tenant_id, table_id) references restaurant_tables;
create unique index one_open_bill_per_table on suspended_sales (tenant_id, table_id) where table_id is not null and resumed_at is null and cancelled_at is null;
alter table sales add column table_id uuid, add foreign key (tenant_id, table_id) references restaurant_tables;
alter table kitchen_orders add column service text not null default 'takeaway' check (service in ('dine_in','takeaway','delivery')),
  add column bill_id uuid, add column created_by uuid, add column ready_at timestamptz,
  add foreign key (tenant_id, bill_id) references suspended_sales, add foreign key (tenant_id, created_by) references users;
alter table kitchen_order_items add column product_name text not null default '', add column cancelled boolean not null default false;
create index on kitchen_orders (tenant_id, status, created_at);
create index on kitchen_order_items (tenant_id, kitchen_order_id);

-- Where a device went, so its warranty can be found by its number.
alter table serial_numbers add column sale_id uuid, add column order_id uuid, add column received_at timestamptz not null default now(), add column sold_at timestamptz,
  add foreign key (tenant_id, sale_id) references sales, add foreign key (tenant_id, order_id) references orders;
create index on serial_numbers (tenant_id, variant_id, status);
create index on inventory_movements (tenant_id, batch_id) where batch_id is not null;
