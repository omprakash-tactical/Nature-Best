-- Rates module: per product, the buy rate and sell rate plus the costs that eat into the margin
-- (wastage %, packing charge, delivery charge). All amounts are per one unit of the product (kg, bag, ...).
-- The calculated figures (total cost, profit, margin) are not stored: they are computed in db/queries/rates.sql
-- so they can never go stale.

CREATE TABLE product_rates (
    id               BIGSERIAL PRIMARY KEY,
    product_id       BIGINT NOT NULL UNIQUE REFERENCES products(id),     -- one rate card per product
    buy_rate         NUMERIC(14,2) NOT NULL CHECK (buy_rate >= 0),
    sell_rate        NUMERIC(14,2) NOT NULL CHECK (sell_rate >= 0),
    wastage_percent  NUMERIC(5,2)  NOT NULL DEFAULT 1 CHECK (wastage_percent >= 0 AND wastage_percent <= 100),
    packing_charge   NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (packing_charge >= 0),
    delivery_charge  NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (delivery_charge >= 0),
    notes            TEXT NOT NULL DEFAULT '',
    created_by       BIGINT REFERENCES users(id),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by       BIGINT REFERENCES users(id),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 'rates' becomes a permission module
ALTER TABLE role_permissions DROP CONSTRAINT role_permissions_module_check;
ALTER TABLE role_permissions ADD CONSTRAINT role_permissions_module_check
    CHECK (module IN ('users','areas','assets','masters','purchases','stock',
                      'sales','udhar','settlements','dashboard','audit','rates'));

-- Buy rates are sensitive: Admin and Executive manage them, Supervisor can only look. Admin can change this later
-- from Roles & Permissions.
WITH matrix(role_code, actions) AS (VALUES
    ('ADMIN',      ARRAY['view','create','edit','delete']),
    ('EXECUTIVE',  ARRAY['view','create','edit','delete']),
    ('SUPERVISOR', ARRAY['view'])
)
INSERT INTO role_permissions (role_id, module, action)
SELECT r.id, 'rates', a.action
FROM matrix m
JOIN roles r ON r.code = m.role_code
CROSS JOIN LATERAL unnest(m.actions) AS a(action)
ON CONFLICT (role_id, module, action) DO NOTHING;
