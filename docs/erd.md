# Database diagram

Generated from the live schema by `pnpm db:erd`. Every table with a `tenant_id` also links to `tenants`; those lines are left out so the diagrams stay readable. 91 tables in total.

## Platform and identity

```mermaid
erDiagram
  users ||--o{ approval_requests : "requested_by"
  users |o--o{ approval_requests : "decided_by"
  tenants ||--o{ domains : "tenant_id"
  platform_admins ||--o{ platform_recovery_codes : "admin_id"
  platform_admins ||--o{ platform_sessions : "admin_id"
  permissions ||--o{ role_permissions : "permission_key"
  roles ||--o{ role_permissions : "role_id"
  devices |o--o{ sessions : "device_id"
  users ||--o{ sessions : "user_id"
  platform_admins ||--o{ subscription_payments : "recorded_by"
  subscriptions ||--o{ subscription_payments : "subscription_id"
  subscription_plans ||--o{ subscriptions : "plan_id"
  tenants ||--o{ subscriptions : "tenant_id"
  feature_flags ||--o{ tenant_features : "feature_key"
  platform_admins |o--o{ tenants : "created_by"
  branches |o--o{ user_roles : "branch_id"
  roles ||--o{ user_roles : "role_id"
  users ||--o{ user_roles : "user_id"
  tenants ||--o{ users : "tenant_id"
  tenant_settings
  audit_logs
```

## Catalog and inventory

```mermaid
erDiagram
  categories |o--o{ categories : "parent_id"
  product_variants ||--o{ inventory : "variant_id"
  warehouses ||--o{ inventory : "warehouse_id"
  product_batches |o--o{ inventory_movements : "batch_id"
  product_variants ||--o{ inventory_movements : "variant_id"
  warehouses ||--o{ inventory_movements : "warehouse_id"
  product_variants ||--o{ product_barcodes : "variant_id"
  product_variants ||--o{ product_batches : "variant_id"
  product_variants |o--o{ product_images : "variant_id"
  products ||--o{ product_images : "product_id"
  products ||--o{ product_variants : "product_id"
  brands |o--o{ products : "brand_id"
  categories |o--o{ products : "category_id"
  suppliers |o--o{ products : "supplier_id"
  product_batches |o--o{ purchase_items : "batch_id"
  product_variants ||--o{ purchase_items : "variant_id"
  purchases ||--o{ purchase_items : "purchase_id"
  suppliers ||--o{ purchases : "supplier_id"
  warehouses ||--o{ purchases : "warehouse_id"
  product_variants ||--o{ serial_numbers : "variant_id"
  warehouses |o--o{ serial_numbers : "warehouse_id"
  product_variants ||--o{ stock_count_items : "variant_id"
  stock_counts ||--o{ stock_count_items : "count_id"
  warehouses ||--o{ stock_counts : "warehouse_id"
  product_variants ||--o{ stock_reservations : "variant_id"
  warehouses ||--o{ stock_reservations : "warehouse_id"
  product_variants ||--o{ stock_transfer_items : "variant_id"
  stock_transfers ||--o{ stock_transfer_items : "transfer_id"
  warehouses ||--o{ stock_transfers : "from_warehouse_id"
  warehouses ||--o{ stock_transfers : "to_warehouse_id"
```

## Online store and orders

```mermaid
erDiagram
  carts ||--o{ cart_items : "cart_id"
  product_variants ||--o{ cart_items : "variant_id"
  carts ||--o{ cart_recovery_events : "cart_id"
  customers |o--o{ carts : "customer_id"
  customers ||--o{ customer_addresses : "customer_id"
  delivery_zones ||--o{ delivery_fee_rules : "zone_id"
  orders ||--o{ order_items : "order_id"
  product_variants ||--o{ order_items : "variant_id"
  orders ||--o{ order_payments : "order_id"
  orders ||--o{ order_status_history : "order_id"
  carts |o--o{ orders : "cart_id"
  customers ||--o{ orders : "customer_id"
  orders ||--o{ stock_reservations : "order_id"
  product_variants ||--o{ stock_reservations : "variant_id"
  themes |o--o{ stores : "theme_key"
  themes ||--o{ theme_settings : "theme_key"
```

## POS and cash

```mermaid
erDiagram
  shifts ||--o{ cash_movements : "shift_id"
  sales |o--o{ receipt_print_events : "sale_id"
  returns ||--o{ return_items : "return_id"
  sale_items |o--o{ return_items : "sale_item_id"
  sales |o--o{ returns : "sale_id"
  shifts |o--o{ returns : "shift_id"
  sales ||--o{ sale_items : "sale_id"
  cash_registers ||--o{ sales : "register_id"
  shifts |o--o{ sales : "shift_id"
  cash_registers ||--o{ shifts : "register_id"
  cash_registers ||--o{ suspended_sales : "register_id"
```

## Accounting

```mermaid
erDiagram
  accounts |o--o{ accounts : "parent_id"
  accounts ||--o{ expense_categories : "account_id"
  expense_categories ||--o{ expenses : "category_id"
  journal_entries ||--o{ expenses : "journal_entry_id"
  journal_entries |o--o{ expenses : "reversed_by_entry_id"
  journal_entries |o--o{ journal_entries : "reverses_entry_id"
  accounts ||--o{ journal_entry_lines : "account_id"
  journal_entries ||--o{ journal_entry_lines : "entry_id"
  accounting_periods
```

## Restaurant

```mermaid
erDiagram
  kitchen_orders ||--o{ kitchen_order_items : "kitchen_order_id"
  product_variants ||--o{ kitchen_order_items : "variant_id"
  restaurant_tables |o--o{ kitchen_orders : "table_id"
  suspended_sales |o--o{ kitchen_orders : "bill_id"
  addon_groups ||--o{ product_addon_groups : "group_id"
  products ||--o{ product_addon_groups : "product_id"
  products ||--o{ product_variants : "product_id"
  product_variants ||--o{ recipe_ingredients : "ingredient_variant_id"
  recipes ||--o{ recipe_ingredients : "recipe_id"
  product_variants ||--o{ recipes : "variant_id"
  restaurant_tables |o--o{ suspended_sales : "table_id"
```

## Tables not drawn above

`analytics_aggregates`, `analytics_events`, `backup_records`, `currencies`, `document_counters`, `governorates`, `idempotency_keys`, `notifications`, `platform_audit_logs`, `platform_notifications`, `qr_codes`, `qr_scan_events`, `restore_jobs`, `security_alerts`, `usage_records`
