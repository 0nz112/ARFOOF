-- سلامة البيانات وعزل المتاجر على مستوى قاعدة البيانات

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 1) دور محدود الصلاحيات تعمل به كل معاملات المتاجر (SET LOCAL ROLE)
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'retail_app') THEN
    CREATE ROLE retail_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;
DO $$ BEGIN
  EXECUTE format('GRANT retail_app TO %I', current_user);
EXCEPTION WHEN others THEN RAISE NOTICE 'grant skipped: %', SQLERRM; END $$;
DO $$ BEGIN EXECUTE format('GRANT USAGE ON SCHEMA %I TO retail_app', current_schema()); END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO retail_app;
-- السجلات إضافة فقط: لا تعديل ولا حذف
REVOKE UPDATE, DELETE ON "StockMovement", "AuditLog" FROM retail_app;
REVOKE INSERT, UPDATE, DELETE ON "Permission", "Organization" FROM retail_app;
REVOKE ALL ON "Session" FROM retail_app;

-- 2) Row Level Security لكل جدول فيه orgId
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT c.table_name FROM information_schema.columns c
           WHERE c.table_schema = 'public' AND c.column_name = 'orgId' LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO retail_app USING ("orgId" = current_setting(''app.org_id'', true)) WITH CHECK ("orgId" = current_setting(''app.org_id'', true))', t);
  END LOOP;
END $$;
ALTER TABLE "Organization" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_self ON "Organization" TO retail_app USING (id = current_setting('app.org_id', true));

-- 3) المخزون لا يتغير إلا عبر حركة مخزنية
CREATE FUNCTION apply_stock_movement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bal numeric; res numeric;
BEGIN
  IF NEW.qty = 0 THEN RAISE EXCEPTION 'ZERO_MOVEMENT'; END IF;
  INSERT INTO "Inventory"(id, "orgId", "warehouseId", "variantId", "onHand", reserved, "updatedAt")
  VALUES (gen_random_uuid()::text, NEW."orgId", NEW."warehouseId", NEW."variantId", NEW.qty, 0, now())
  ON CONFLICT ("warehouseId", "variantId")
  DO UPDATE SET "onHand" = "Inventory"."onHand" + NEW.qty, "updatedAt" = now()
  RETURNING "onHand", reserved INTO bal, res;
  IF NEW.qty < 0 AND bal - res < 0 AND coalesce(current_setting('app.allow_negative', true), '') <> 'on' THEN
    RAISE EXCEPTION 'INSUFFICIENT_STOCK:%', NEW."variantId";
  END IF;
  NEW."balanceAfter" := bal;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_movement_apply BEFORE INSERT ON "StockMovement" FOR EACH ROW EXECUTE FUNCTION apply_stock_movement();

CREATE FUNCTION guard_inventory() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() < 2 THEN
    IF (TG_OP = 'INSERT' AND NEW."onHand" <> 0) OR (TG_OP = 'UPDATE' AND NEW."onHand" IS DISTINCT FROM OLD."onHand") THEN
      RAISE EXCEPTION 'DIRECT_STOCK_EDIT_FORBIDDEN';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.reserved > OLD.reserved AND NEW."onHand" - NEW.reserved < 0 THEN
    RAISE EXCEPTION 'INSUFFICIENT_STOCK:%', NEW."variantId";
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_guard BEFORE INSERT OR UPDATE ON "Inventory" FOR EACH ROW EXECUTE FUNCTION guard_inventory();

-- 4) قيود
ALTER TABLE "Inventory" ADD CONSTRAINT inv_reserved_nonneg CHECK (reserved >= 0);
ALTER TABLE "ProductVariant" ADD CONSTRAINT variant_prices CHECK (price >= 0 AND "costPrice" >= 0 AND coalesce("salePrice", 0) >= 0 AND coalesce("wholesalePrice", 0) >= 0);
ALTER TABLE "SaleItem" ADD CONSTRAINT sale_item_qty CHECK (qty > 0 AND "returnedQty" >= 0 AND "returnedQty" <= qty);
ALTER TABLE "Sale" ADD CONSTRAINT sale_total CHECK (total >= 0 AND due >= 0);
ALTER TABLE "OrderItem" ADD CONSTRAINT order_item_qty CHECK (qty > 0);
ALTER TABLE "Payment" ADD CONSTRAINT payment_amount CHECK (amount > 0);
ALTER TABLE "Expense" ADD CONSTRAINT expense_amount CHECK (amount > 0);
ALTER TABLE "StockReservation" ADD CONSTRAINT reservation_qty CHECK (qty > 0);
ALTER TABLE "PurchaseItem" ADD CONSTRAINT purchase_item_qty CHECK (qty > 0 AND "receivedQty" <= qty AND "returnedQty" <= "receivedQty");
ALTER TABLE "Coupon" ADD CONSTRAINT coupon_value CHECK (value > 0 AND (type <> 'PERCENT' OR value <= 100));
ALTER TABLE "Customer" ADD CONSTRAINT customer_points CHECK (points >= 0);
CREATE UNIQUE INDEX one_open_session_per_user ON "CashierSession"("userId") WHERE status = 'OPEN';
CREATE UNIQUE INDEX one_default_warehouse_per_branch ON "Warehouse"("branchId") WHERE "isDefault";
CREATE UNIQUE INDEX one_online_warehouse_per_org ON "Warehouse"("orgId") WHERE "sellsOnline";

-- 5) بحث عربي ذكي: توحيد الهمزات والتاء المربوطة وإزالة التشكيل
CREATE FUNCTION ar_norm(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT lower(translate(regexp_replace(coalesce(t, ''), '[ً-ٰٟـ]', '', 'g'), 'أإآٱةىؤئ٠١٢٣٤٥٦٧٨٩', 'ااااهيوي0123456789'))
$$;
CREATE INDEX product_search_idx ON "Product" USING gin (ar_norm("nameAr" || ' ' || "nameEn" || ' ' || "shortDesc") gin_trgm_ops);
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO retail_app;
