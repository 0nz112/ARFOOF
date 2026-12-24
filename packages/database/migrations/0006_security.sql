-- Row level security, grants and the few narrow functions that cross a tenant boundary.
-- Roles (created by the bootstrap step):
--   app_owner     owns every object; NOLOGIN; not a superuser; FORCE RLS applies to it too
--   app_tenant    merchant requests; sees only rows of app.tenant_id
--   app_platform  Super Admin requests; has no grant at all on merchant business tables

do $$ declare t record; begin
  for t in select c.oid, c.relname,
                  exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'updated_at' and not a.attisdropped) as has_updated,
                  exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and a.attnotnull and not a.attisdropped) as is_tenant
           from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> 'schema_migrations'
  loop
    if t.has_updated then
      execute format('create trigger touch_updated_at before update on %I for each row execute function set_updated_at()', t.relname);
    end if;
    if t.is_tenant then
      execute format('alter table %I enable row level security', t.relname);
      execute format('alter table %I force row level security', t.relname);
      execute format('create policy tenant_isolation on %I using (tenant_id = current_tenant_id()) with check (tenant_id = current_tenant_id())', t.relname);
      execute format('grant select, insert, update on %I to app_tenant', t.relname);
    end if;
  end loop;
end $$;

-- tenants is keyed by id rather than tenant_id.
alter table tenants enable row level security;
alter table tenants force row level security;
create policy own_tenant on tenants for select using (id = current_tenant_id());
create policy platform_all on tenants to app_platform using (true) with check (true);
create policy owner_read on tenants for select to app_owner using (true);
create policy owner_provision on tenants for update to app_owner using (id = current_tenant_id()) with check (id = current_tenant_id());
-- Merchants never see internal notes.
grant select (id, slug, name, status, category, provisioned_at, onboarded_at, created_at) on tenants to app_tenant;

-- Append-only records: no UPDATE/DELETE grant, and a trigger that stops the owner role as well.
do $$ declare t text; begin
  foreach t in array array['audit_logs','platform_audit_logs','subscription_payments','inventory_movements','journal_entries','journal_entry_lines',
    'sales','sale_items','returns','return_items','cash_movements','order_status_history','order_payments','receipt_print_events'] loop
    execute format('revoke update on %I from app_tenant', t);
    execute format('create trigger append_only before update or delete on %I for each row execute function forbid_change()', t);
    execute format('create trigger no_truncate before truncate on %I execute function forbid_change()', t);
  end loop;
end $$;

-- Merchants may read, not write, what the platform controls. Balances belong to the ledger triggers.
do $$ declare t text; begin
  foreach t in array array['subscriptions','subscription_payments','tenant_features','usage_records','domains','inventory'] loop
    execute format('revoke insert, update on %I from app_tenant', t);
  end loop;
end $$;
-- Hard deletes are limited to rows with no history value.
grant delete on role_permissions, user_roles, cart_items, delivery_fee_rules, recipe_ingredients, product_barcodes, stock_transfer_items, stock_count_items to app_tenant;
-- Ownership can only be assigned by the platform.
revoke insert, update on users from app_tenant;
grant insert (tenant_id, id, username, full_name, email, phone, password_hash, must_change_password, status, locale) on users to app_tenant;
grant update (username, full_name, email, phone, password_hash, must_change_password, status, locale, approval_pin_hash, last_login_at, last_activity_at) on users to app_tenant;

grant select on currencies, governorates, permissions, feature_flags, themes, subscription_plans to app_tenant, app_platform;

grant select, insert, update on platform_admins, platform_recovery_codes, platform_sessions, tenants, subscription_plans, feature_flags,
  platform_notifications, themes, backup_records, restore_jobs to app_platform;
grant select, insert on platform_audit_logs to app_platform;
do $$ declare t text; begin
  foreach t in array array['subscriptions','subscription_payments','tenant_features','usage_records','domains'] loop
    execute format('create policy platform_all on %I to app_platform using (true) with check (true)', t);
    execute format('grant select, insert, update on %I to app_platform', t);
  end loop;
end $$;
revoke update on subscription_payments from app_platform;

-- ---------------------------------------------------------------- lookups made before a tenant is known
create policy owner_lookup on sessions for select to app_owner using (true);
create policy owner_lookup on domains for select to app_owner using (true);
create policy owner_lookup on subscriptions for select to app_owner using (true);

-- Inside a definer function current_user is the owner, so ask who opened the connection.
create function current_user_is_platform() returns boolean language sql stable as $$ select session_user = 'app_platform' $$;
create function subscription_state(s subscriptions) returns text language sql stable as $$
  select case
    when s.ends_at + make_interval(days => s.grace_days) <= now() then 'expired'
    when s.ends_at <= now() then 'grace'
    when s.billing_cycle = 'trial' then 'trial'
    when s.ends_at <= now() + interval '7 days' then 'expiring'
    else 'active' end
$$;
-- One word that says what a merchant may do right now.
create function tenant_state(t uuid) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select case when x.status in ('suspended','archived') then x.status
              when s.id is null then 'expired'
              when subscription_state(s) = 'expired' then 'expired'
              when x.status = 'pending' then 'pending'
              else subscription_state(s) end
  from tenants x left join subscriptions s on s.tenant_id = x.id and s.is_current
  where x.id = t and (current_user_is_platform() or x.id = current_tenant_id())
$$;
create function auth_tenant_by_slug(p_slug text) returns uuid language sql stable security definer set search_path = public, pg_temp as
$$ select id from tenants where slug = p_slug $$;
create function auth_session(p_hash bytea) returns table (tenant_id uuid, session_id uuid, user_id uuid)
  language sql stable security definer set search_path = public, pg_temp as $$
  select s.tenant_id, s.id, s.user_id from sessions s
  where s.token_hash = p_hash and s.revoked_at is null and s.expires_at > now()
$$;
-- Only verified hostnames resolve; an unknown Host header yields nothing.
create function resolve_domain(p_hostname text) returns table (tenant_id uuid, surface text)
  language sql stable security definer set search_path = public, pg_temp as
$$ select d.tenant_id, d.surface from domains d where d.hostname = lower(p_hostname) and d.verified_at is not null $$;

-- A merchant becomes active when the owner sets their own password for the first time.
create function activate_own_tenant() returns void language sql security definer set search_path = public, pg_temp as
$$ update tenants set status = 'active' where id = current_tenant_id() and status = 'pending' $$;

-- ---------------------------------------------------------------- platform operations on one named tenant
create function provision_tenant(p_tenant uuid, p_owner jsonb, p_roles jsonb) returns uuid
  language plpgsql security definer set search_path = public, pg_temp as $$
declare t tenants; v_branch uuid; v_wh uuid; r jsonb; v_role uuid; v_owner uuid; previous text := current_setting('app.tenant_id', true);
begin
  perform set_config('app.tenant_id', p_tenant::text, true);
  select * into t from tenants where id = p_tenant for update;
  if not found then raise exception 'NOT_FOUND'; end if;

  insert into tenant_settings (tenant_id, name_ar, phone) values (t.id, t.name, p_owner->>'phone') on conflict do nothing;
  insert into branches (tenant_id, name, is_default) values (t.id, 'الفرع الرئيسي', true) on conflict do nothing;
  select id into v_branch from branches where tenant_id = t.id and is_default;
  insert into warehouses (tenant_id, branch_id, name, is_default, serves_storefront) values (t.id, v_branch, 'المخزن الرئيسي', true, true) on conflict do nothing;
  select id into v_wh from warehouses where tenant_id = t.id and is_default;
  insert into cash_registers (tenant_id, branch_id, warehouse_id, name) values (t.id, v_branch, v_wh, 'الصندوق 1') on conflict do nothing;
  insert into stores (tenant_id) values (t.id) on conflict do nothing;

  for r in select * from jsonb_array_elements(p_roles) loop
    insert into roles (tenant_id, system_key, name_ar, name_en) values (t.id, r->>'key', r->>'nameAr', r->>'nameEn') on conflict do nothing returning id into v_role;
    -- Only fill permissions for roles created now, so a re-run never undoes the merchant's edits.
    if v_role is not null then
      insert into role_permissions (tenant_id, role_id, permission_key)
        select t.id, v_role, jsonb_array_elements_text(r->'permissions') on conflict do nothing;
    end if;
    v_role := null;
  end loop;

  insert into users (tenant_id, username, full_name, email, phone, password_hash, is_owner)
    values (t.id, p_owner->>'username', p_owner->>'fullName', p_owner->>'email', p_owner->>'phone', p_owner->>'passwordHash', true)
    on conflict do nothing;
  select id into v_owner from users where tenant_id = t.id and is_owner;

  insert into accounts (tenant_id, code, system_key, name_ar, name_en, type) values
    (t.id,'1000','cash','النقد في الصندوق','Cash on hand','asset'), (t.id,'1010','bank','البنك','Bank','asset'),
    (t.id,'1050','cash_in_delivery','نقد لدى التوصيل','Cash with delivery','asset'), (t.id,'1100','receivable','ذمم مدينة','Accounts receivable','asset'),
    (t.id,'1200','inventory','المخزون','Inventory','asset'), (t.id,'2000','payable','ذمم دائنة للموردين','Accounts payable','liability'),
    (t.id,'3000','owner_equity','رأس المال','Owner equity','equity'), (t.id,'3900','retained_earnings','أرباح محتجزة','Retained earnings','equity'),
    (t.id,'4000','sales','المبيعات','Sales','income'), (t.id,'4010','sales_discounts','خصومات المبيعات','Sales discounts','income'),
    (t.id,'4020','sales_returns','مردودات المبيعات','Sales returns','income'), (t.id,'4100','delivery_income','إيراد التوصيل','Delivery income','income'),
    (t.id,'5000','cogs','كلفة البضاعة المباعة','Cost of goods sold','expense'), (t.id,'5100','stock_loss','تلف ونقص المخزون','Stock loss','expense'),
    (t.id,'5200','cash_difference','فروقات الصندوق','Cash over and short','expense'), (t.id,'6000','operating_expenses','مصاريف تشغيلية','Operating expenses','expense')
    on conflict do nothing;
  insert into expense_categories (tenant_id, name_ar, name_en, account_id)
    select t.id, n.ar, n.en, a.id from accounts a, (values ('إيجار','Rent'),('رواتب','Salaries'),('كهرباء ومولدة','Electricity and generator'),('نقل','Transport'),('أخرى','Other')) n(ar,en)
    where a.tenant_id = t.id and a.system_key = 'operating_expenses' on conflict do nothing;

  update tenants set provisioned_at = coalesce(provisioned_at, now()) where id = t.id;
  perform set_config('app.tenant_id', coalesce(previous, ''), true);
  return v_owner;
end $$;

create function platform_reset_owner_password(p_tenant uuid, p_hash text) returns uuid
  language plpgsql security definer set search_path = public, pg_temp as $$
declare v_owner uuid; previous text := current_setting('app.tenant_id', true);
begin
  perform set_config('app.tenant_id', p_tenant::text, true);
  update users set password_hash = p_hash, must_change_password = true, status = 'active' where tenant_id = p_tenant and is_owner returning id into v_owner;
  update sessions set revoked_at = now() where tenant_id = p_tenant and user_id = v_owner and revoked_at is null;
  perform set_config('app.tenant_id', coalesce(previous, ''), true);
  return v_owner;
end $$;
create function platform_revoke_sessions(p_tenant uuid) returns integer
  language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer; previous text := current_setting('app.tenant_id', true);
begin
  perform set_config('app.tenant_id', p_tenant::text, true);
  update sessions set revoked_at = now() where tenant_id = p_tenant and revoked_at is null;
  get diagnostics n = row_count;
  perform set_config('app.tenant_id', coalesce(previous, ''), true);
  return n;
end $$;
-- Filters name the tenant explicitly: owner_lookup policies would otherwise let these functions see every session.
-- Counts only: the platform learns how much a merchant uses, never what is in it.
create function platform_tenant_usage(p_tenant uuid) returns jsonb
  language plpgsql security definer set search_path = public, pg_temp as $$
declare result jsonb; previous text := current_setting('app.tenant_id', true);
begin
  perform set_config('app.tenant_id', p_tenant::text, true);
  select jsonb_build_object(
    'products', (select count(*) from products where tenant_id = p_tenant and deleted_at is null),
    'employees', (select count(*) from users where tenant_id = p_tenant and status = 'active' and not is_owner),
    'branches', (select count(*) from branches where tenant_id = p_tenant and is_active),
    'orders', (select count(*) from orders where tenant_id = p_tenant), 'sales', (select count(*) from sales where tenant_id = p_tenant),
    'storageBytes', (select coalesce(sum(bytes),0) from product_images where tenant_id = p_tenant),
    'activeSessions', (select count(*) from sessions where tenant_id = p_tenant and revoked_at is null and expires_at > now()),
    'lastActivityAt', (select max(last_activity_at) from users where tenant_id = p_tenant),
    'owner', (select jsonb_build_object('fullName', full_name, 'username', username, 'phone', phone, 'email', email) from users where tenant_id = p_tenant and is_owner)
  ) into result;
  perform set_config('app.tenant_id', coalesce(previous, ''), true);
  return result;
end $$;
-- Writes an entry to the merchant's own audit log when the platform acts on their account.
create function platform_note_in_tenant_audit(p_tenant uuid, p_admin uuid, p_action text, p_reason text, p_request text) returns void
  language plpgsql security definer set search_path = public, pg_temp as $$
declare previous text := current_setting('app.tenant_id', true);
begin
  perform set_config('app.tenant_id', p_tenant::text, true);
  insert into audit_logs (tenant_id, actor_type, actor_id, action, entity_type, entity_id, reason, request_id)
    values (p_tenant, 'platform_admin', p_admin, p_action, 'tenant', p_tenant::text, p_reason, p_request);
  perform set_config('app.tenant_id', coalesce(previous, ''), true);
end $$;

-- PostgreSQL lets everyone execute new functions by default; take that away and grant one by one.
revoke execute on all functions in schema public from public;
grant execute on function current_tenant_id(), set_updated_at(), forbid_change(), freeze_tenant_id(), chain_audit_entry(), audit_entry_hash(audit_logs),
  subscription_state(subscriptions), tenant_state(uuid), current_user_is_platform() to app_tenant, app_platform;
grant execute on function first_broken_audit_seq(), next_document_number(text), protect_closed_shift(), require_open_shift_for_cash(),
  check_entry_period(), lines_only_while_posting(), check_entry_balance(), apply_inventory_movement(), apply_stock_reservation(),
  auth_tenant_by_slug(text), auth_session(bytea), resolve_domain(text), activate_own_tenant() to app_tenant;
grant execute on function provision_tenant(uuid, jsonb, jsonb), platform_reset_owner_password(uuid, text), platform_revoke_sessions(uuid),
  platform_tenant_usage(uuid), platform_note_in_tenant_audit(uuid, uuid, text, text, text) to app_platform;
