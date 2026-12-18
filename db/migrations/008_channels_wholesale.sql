-- Wholesale / door-to-door / online selling, supplier types, supplier payments and overhead costing.
--
-- Business flow this supports:
--   buy from a distributor, manufacturer or supplier  ->  MASTER STOCK
--   wrapper / labour / electricity ... are recorded as Expenses and ALLOCATED to packing runs, so they become part of the
--   product's cost (the allocated part is no longer counted again as a running expense)
--   ->  sell through three CHANNELS, each with its own rate and minimum order quantity (MOQ) per product:
--         DOOR_TO_DOOR  executives selling at the door (area stock; the area's Stock price still applies)
--         WHOLESALE     bulk buyers (shops, traders), MOQ in kg/packets, usually on credit, can be served from master stock
--         ONLINE        website / app / WhatsApp orders, paid in advance

-- ---------- suppliers: distributor / manufacturer / supplier ----------
ALTER TABLE distributors
    ADD COLUMN supplier_type VARCHAR(12) NOT NULL DEFAULT 'DISTRIBUTOR'
        CHECK (supplier_type IN ('DISTRIBUTOR', 'MANUFACTURER', 'SUPPLIER'));

-- ---------- customers: retail or wholesale buyer ----------
ALTER TABLE customers
    ADD COLUMN customer_type VARCHAR(10) NOT NULL DEFAULT 'RETAIL' CHECK (customer_type IN ('RETAIL', 'WHOLESALE')),
    ADD COLUMN gstin VARCHAR(15) NOT NULL DEFAULT '';

-- ---------- sales channels ----------
CREATE TABLE sales_channels (
    code             VARCHAR(14) PRIMARY KEY CHECK (code IN ('DOOR_TO_DOOR', 'WHOLESALE', 'ONLINE')),
    name             VARCHAR(40) NOT NULL,
    min_order_value  NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (min_order_value >= 0),   -- minimum bill total
    allow_udhar      BOOLEAN NOT NULL DEFAULT TRUE,                                    -- can a bill be left partly unpaid?
    is_active        BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order       SMALLINT NOT NULL DEFAULT 0,
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO sales_channels (code, name, min_order_value, allow_udhar, sort_order) VALUES
    ('DOOR_TO_DOOR', 'Door to door', 0,    TRUE,  1),
    ('WHOLESALE',    'Wholesale',    5000, TRUE,  2),
    ('ONLINE',       'Online',       0,    FALSE, 3);

-- One row per product and channel: the selling rate and the minimum order quantity (MOQ) in the product's own unit.
CREATE TABLE product_channel_rates (
    id          BIGSERIAL PRIMARY KEY,
    product_id  BIGINT NOT NULL REFERENCES products(id),
    channel     VARCHAR(14) NOT NULL REFERENCES sales_channels(code),
    sell_rate   NUMERIC(14,2) NOT NULL CHECK (sell_rate > 0),
    min_qty     NUMERIC(12,3) NOT NULL DEFAULT 1 CHECK (min_qty > 0),
    updated_by  BIGINT REFERENCES users(id),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (product_id, channel)
);

ALTER TABLE sales
    ADD COLUMN channel        VARCHAR(14) NOT NULL DEFAULT 'DOOR_TO_DOOR' REFERENCES sales_channels(code),
    ADD COLUMN order_ref      VARCHAR(60) NOT NULL DEFAULT '',            -- online order id / wholesale PO number
    ADD COLUMN stock_area_id  BIGINT REFERENCES areas(id);                -- where the goods came from (the master warehouse for bulk deals)
UPDATE sales SET stock_area_id = area_id;
ALTER TABLE sales ALTER COLUMN stock_area_id SET NOT NULL;
CREATE INDEX ix_sales_channel_date ON sales(channel, sale_date);

-- How the PAID part of a bill was received. (payment_mode turns into MIXED / UDHAR on part-paid bills, which lost this.)
-- Month-end settlement must count only physical CASH, not UPI / bank money.
ALTER TABLE sales ADD COLUMN paid_mode VARCHAR(6) CHECK (paid_mode IN ('CASH', 'UPI', 'BANK'));
UPDATE sales SET paid_mode = CASE WHEN payment_mode IN ('CASH', 'UPI', 'BANK') THEN payment_mode
                                  WHEN amount_paid > 0 THEN 'CASH' END;
ALTER TABLE settlements ADD COLUMN digital_collected NUMERIC(14,2) NOT NULL DEFAULT 0;   -- UPI / bank money (not in the cash box)

-- ---------- supplier payments (a purchase can be paid in instalments) ----------
CREATE TABLE purchase_payments (
    id            BIGSERIAL PRIMARY KEY,
    purchase_id   BIGINT NOT NULL REFERENCES purchases(id),
    payment_date  DATE NOT NULL,
    amount        NUMERIC(14,2) NOT NULL CHECK (amount > 0),
    mode          VARCHAR(6) NOT NULL CHECK (mode IN ('CASH', 'UPI', 'BANK')),
    remarks       VARCHAR(255) NOT NULL DEFAULT '',
    created_by    BIGINT REFERENCES users(id),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_purchase_payments_purchase ON purchase_payments(purchase_id);

-- ---------- overhead costing: expenses -> packing runs -> product cost ----------
ALTER TABLE expenses DROP CONSTRAINT expenses_category_check;
ALTER TABLE expenses ADD CONSTRAINT expenses_category_check CHECK (category IN
    ('SALARY','RENT','ELECTRICITY','FUEL','TRANSPORT','PACKING','MARKETING','REPAIR',
     'INTERNET_PHONE','OFFICE','TEA_FOOD','LICENCE_TAX','OTHER','LABOUR'));

ALTER TABLE packing_runs ADD COLUMN overhead_cost NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (overhead_cost >= 0);

-- Part (or all) of an expense that was added to the cost of a packing run. The allocated part is inventory cost, it
-- reaches the profit & loss through cost of goods sold when the packs are sold, so reports must not count it twice.
CREATE TABLE expense_allocations (
    id               BIGSERIAL PRIMARY KEY,
    expense_id       BIGINT NOT NULL REFERENCES expenses(id),
    packing_run_id   BIGINT NOT NULL REFERENCES packing_runs(id),
    amount           NUMERIC(14,2) NOT NULL CHECK (amount > 0),
    created_by       BIGINT REFERENCES users(id),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_expense_alloc_expense ON expense_allocations(expense_id);
CREATE INDEX ix_expense_alloc_run ON expense_allocations(packing_run_id);
CREATE TRIGGER trg_expense_allocations_immutable BEFORE UPDATE OR DELETE ON expense_allocations
    FOR EACH ROW EXECUTE FUNCTION fn_block_change();

-- expenses with how much of each was moved into product cost, and what is left as a running expense
CREATE VIEW v_expenses AS
SELECT e.*, COALESCE(a.allocated, 0)::NUMERIC(14,2) AS allocated_amount,
       (e.amount - COALESCE(a.allocated, 0))::NUMERIC(14,2) AS running_amount
FROM expenses e
LEFT JOIN (SELECT expense_id, SUM(amount) AS allocated FROM expense_allocations GROUP BY expense_id) a ON a.expense_id = e.id;

-- never allocate more than the expense amount (row lock on the expense serialises concurrent allocations)
CREATE OR REPLACE FUNCTION fn_check_expense_allocation() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE v_amount NUMERIC; v_used NUMERIC;
BEGIN
    SELECT amount INTO v_amount FROM expenses WHERE id = NEW.expense_id FOR UPDATE;
    SELECT COALESCE(SUM(amount), 0) INTO v_used FROM expense_allocations WHERE expense_id = NEW.expense_id;
    IF v_used + NEW.amount > v_amount THEN
        RAISE EXCEPTION 'Only % of this expense is still unallocated.', v_amount - v_used;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER trg_expense_allocation_limit BEFORE INSERT ON expense_allocations
    FOR EACH ROW EXECUTE FUNCTION fn_check_expense_allocation();

-- ---------- permissions ----------
-- master_stock: view (already) + create = manual stock entries in the warehouse (admin) + edit = may sell from master stock
-- (wholesale / online deals served straight from the warehouse).
WITH matrix(role_code, module, actions) AS (VALUES
    ('ADMIN',      'master_stock', ARRAY['create', 'edit']),
    ('SUPERVISOR', 'master_stock', ARRAY['edit']),
    ('EXECUTIVE',  'master_stock', ARRAY['view', 'edit'])
)
INSERT INTO role_permissions (role_id, module, action)
SELECT r.id, m.module, a.action
FROM matrix m
JOIN roles r ON r.code = m.role_code
CROSS JOIN LATERAL unnest(m.actions) AS a(action)
ON CONFLICT (role_id, module, action) DO NOTHING;

-- ---------- clean-up ----------
-- An earlier sample-data script created customers in the hidden master warehouse "area". A customer there can never be
-- billed (nobody has access to that area), so unused ones are removed. Any with history are left alone.
DELETE FROM customers c USING areas a
WHERE a.id = c.area_id AND a.is_master
  AND NOT EXISTS (SELECT 1 FROM customer_ledger l WHERE l.customer_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM sales s WHERE s.customer_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.customer_id = c.id);
