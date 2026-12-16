-- Stock flow:  buy from distributor  →  MASTER STOCK (bulk, central warehouse)
--              →  PACKING (bulk kg broken into 250 g packets, family packs, branded packs)
--              →  DISPATCH by a supervisor to each area  →  AREA STOCK, which executives sell from.
--
-- The master warehouse is stored as one special hidden "area" (areas.is_master). That way the existing stock
-- table, weighted-average costing, immutable ledger and health check serve master stock too, and nothing else
-- (purchases, ledger, reconciliation) had to be re-built. Users are never assigned to it and it never shows in
-- area lists, sales, settlements or area reports.

ALTER TABLE areas ADD COLUMN is_master BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX ux_one_master_area ON areas (is_master) WHERE is_master;
INSERT INTO areas (name, code, description, is_master)
VALUES ('Master Warehouse', 'MST', 'Central stock: purchases land here, then are packed and dispatched to areas', TRUE);

CREATE OR REPLACE FUNCTION fn_user_area_ids(p_user_id BIGINT)
RETURNS SETOF BIGINT LANGUAGE sql STABLE AS $$
    SELECT a.id FROM areas a
    WHERE a.is_active AND NOT a.is_master AND (
        EXISTS (SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id
                WHERE u.id = p_user_id AND r.sees_all_areas)
        OR a.id IN (SELECT area_id FROM user_areas WHERE user_id = p_user_id)
    )
$$;

-- A pack product is made from a bulk product: e.g. "Almonds 250 g packet" = 0.25 kg of "Almonds (Badam)".
ALTER TABLE products
    ADD COLUMN parent_product_id BIGINT REFERENCES products(id),
    ADD COLUMN pack_weight NUMERIC(8,3) CHECK (pack_weight > 0),          -- kg of the parent in one pack
    ADD CONSTRAINT ck_pack_pair CHECK ((parent_product_id IS NULL) = (pack_weight IS NULL)),
    ADD CONSTRAINT ck_pack_not_self CHECK (parent_product_id IS DISTINCT FROM id);
CREATE INDEX ix_products_parent ON products(parent_product_id);

ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_movement_type_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_movement_type_check CHECK (movement_type IN
    ('PURCHASE','OPENING','SALE','SALE_RETURN','DAMAGE','ADJUSTMENT','SETTLEMENT',
     'PACK_OUT','PACK_IN','TRANSFER_OUT','TRANSFER_IN'));

-- Packing: bulk goes out of master stock, packs come in. Cost of a pack = bulk cost + wastage + branding / pouch cost.
CREATE TABLE packing_runs (
    id                      BIGSERIAL PRIMARY KEY,
    run_number              VARCHAR(40) NOT NULL UNIQUE,
    run_date                DATE NOT NULL,
    source_product_id       BIGINT NOT NULL REFERENCES products(id),
    pack_product_id         BIGINT NOT NULL REFERENCES products(id),
    packs                   INTEGER NOT NULL CHECK (packs > 0),
    kg_packed               NUMERIC(12,3) NOT NULL,                       -- packs x pack weight
    wastage_kg              NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (wastage_kg >= 0),
    material_cost_per_pack  NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (material_cost_per_pack >= 0),   -- pouch, label, branding
    bulk_unit_cost          NUMERIC(14,2) NOT NULL,                       -- master average cost per kg at that time
    pack_unit_cost          NUMERIC(14,2) NOT NULL,                       -- resulting cost of one pack
    notes                   TEXT NOT NULL DEFAULT '',
    created_by              BIGINT REFERENCES users(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_packing_runs_date ON packing_runs(run_date);

-- Dispatch (stock transfer) from master stock to one area, made by a supervisor.
CREATE TABLE stock_dispatches (
    id               BIGSERIAL PRIMARY KEY,
    dispatch_number  VARCHAR(40) NOT NULL UNIQUE,
    dispatch_date    DATE NOT NULL,
    area_id          BIGINT NOT NULL REFERENCES areas(id),
    notes            TEXT NOT NULL DEFAULT '',
    total_cost       NUMERIC(14,2) NOT NULL DEFAULT 0,
    created_by       BIGINT REFERENCES users(id),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_dispatches_area_date ON stock_dispatches(area_id, dispatch_date);

CREATE TABLE stock_dispatch_items (
    id           BIGSERIAL PRIMARY KEY,
    dispatch_id  BIGINT NOT NULL REFERENCES stock_dispatches(id) ON DELETE CASCADE,
    product_id   BIGINT NOT NULL REFERENCES products(id),
    quantity     NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
    unit_cost    NUMERIC(14,2) NOT NULL,
    UNIQUE (dispatch_id, product_id)
);

ALTER TABLE role_permissions DROP CONSTRAINT role_permissions_module_check;
ALTER TABLE role_permissions ADD CONSTRAINT role_permissions_module_check
    CHECK (module IN ('users','areas','assets','masters','purchases','stock',
                      'sales','udhar','settlements','dashboard','audit','rates','payroll','expenses',
                      'master_stock','packing','dispatch'));

-- Admin buys and packs; packers (Employee role) pack; supervisors dispatch to their areas; executives can see what was
-- sent to their area. Admin can change all of this from Roles & Permissions.
WITH matrix(role_code, module, actions) AS (VALUES
    ('ADMIN',      'master_stock', ARRAY['view']),
    ('SUPERVISOR', 'master_stock', ARRAY['view']),
    ('EMPLOYEE',   'master_stock', ARRAY['view']),
    ('ADMIN',      'packing',      ARRAY['view','create']),
    ('EMPLOYEE',   'packing',      ARRAY['view','create']),
    ('SUPERVISOR', 'packing',      ARRAY['view']),
    ('ADMIN',      'dispatch',     ARRAY['view','create']),
    ('SUPERVISOR', 'dispatch',     ARRAY['view','create']),
    ('EXECUTIVE',  'dispatch',     ARRAY['view'])
)
INSERT INTO role_permissions (role_id, module, action)
SELECT r.id, m.module, a.action
FROM matrix m
JOIN roles r ON r.code = m.role_code
CROSS JOIN LATERAL unnest(m.actions) AS a(action)
ON CONFLICT (role_id, module, action) DO NOTHING;
