-- Product numbers for in-store barcodes and SKUs come from document_counters; nothing else is needed for the catalogue.
alter table orders add column stock_state text not null default 'reserved' check (stock_state in ('reserved','released','shipped','restocked'));
alter table orders add column source text;
alter table tenant_settings add column store_message text not null default '', add column hero_title text not null default '', add column hero_text text not null default '';

-- The setup wizard finishes here; merchants have no other write access to their tenant row.
create function finish_onboarding(p_category text) returns void language sql security definer set search_path = public, pg_temp as
$$ update tenants set category = p_category, onboarded_at = coalesce(onboarded_at, now()) where id = current_tenant_id() $$;
revoke execute on function finish_onboarding(text) from public;
grant execute on function finish_onboarding(text) to app_tenant;

create index on orders (tenant_id, phone);
create index on analytics_events (tenant_id, occurred_at);
create index on sale_items (tenant_id, sale_id);
create index on order_items (tenant_id, order_id);
create index on return_items (tenant_id, return_id);
create index on returns (tenant_id, sale_id);
