-- =====================================================================
-- AreaSales — core schema (PostgreSQL 14+)
-- Areas are the backbone: almost every business row carries area_id.
-- Money = NUMERIC(14,2), quantity = NUMERIC(12,3). Never FLOAT.
-- =====================================================================

-- ---------- Users, roles, areas ----------
CREATE TABLE areas (
    id           BIGSERIAL PRIMARY KEY,
    name         VARCHAR(120) NOT NULL UNIQUE,
    code         VARCHAR(20)  NOT NULL UNIQUE,
    description  TEXT NOT NULL DEFAULT '',
    is_active    BOOLEAN NOT NULL DEFAULT TRUE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE roles (
    id              SMALLSERIAL PRIMARY KEY,
    code            VARCHAR(20) NOT NULL UNIQUE
                    CHECK (code IN ('ADMIN','EXECUTIVE','SUPERVISOR','EMPLOYEE','DRIVER','LOADER')),
    name            VARCHAR(50) NOT NULL,
    sees_all_areas  BOOLEAN NOT NULL DEFAULT FALSE
);

-- Configurable role → permission matrix
CREATE TABLE role_permissions (
    id       BIGSERIAL PRIMARY KEY,
    role_id  SMALLINT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    module   VARCHAR(30) NOT NULL CHECK (module IN ('users','areas','assets','masters','purchases','stock',
                                                     'sales','udhar','settlements','dashboard','audit')),
    action   VARCHAR(20) NOT NULL CHECK (action IN ('view','create','edit','delete','approve','collect')),
    UNIQUE (role_id, module, action)
);

CREATE TABLE users (
    id             BIGSERIAL PRIMARY KEY,
    username       VARCHAR(150) NOT NULL UNIQUE,
    password_hash  VARCHAR(255) NOT NULL,           -- PBKDF2 (Django hasher format)
    full_name      VARCHAR(150) NOT NULL,
    email          VARCHAR(254) NOT NULL DEFAULT '',
    phone          VARCHAR(15)  NOT NULL DEFAULT '',
    role_id        SMALLINT NOT NULL REFERENCES roles(id),
    is_active      BOOLEAN NOT NULL DEFAULT TRUE,
    token_version  INTEGER NOT NULL DEFAULT 0,      -- bump to invalidate every token of the user
    last_login     TIMESTAMPTZ,
    created_by     BIGINT REFERENCES users(id),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_areas (
    user_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    area_id  BIGINT NOT NULL REFERENCES areas(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, area_id)
);

-- Refresh tokens (rotation + revocation on logout)
CREATE TABLE refresh_tokens (
    jti         UUID PRIMARY KEY,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at  TIMESTAMPTZ NOT NULL,
    revoked_at  TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_refresh_tokens_user ON refresh_tokens(user_id);

-- Login attempts (brute-force lockout)
CREATE TABLE login_attempts (
    id           BIGSERIAL PRIMARY KEY,
    username     VARCHAR(150) NOT NULL,
    ip_address   INET,
    success      BOOLEAN NOT NULL,
    attempted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_login_attempts_user_time ON login_attempts(username, attempted_at DESC);

-- ---------- Masters ----------
CREATE TABLE distributors (
    id              BIGSERIAL PRIMARY KEY,
    name            VARCHAR(150) NOT NULL,
    contact_person  VARCHAR(120) NOT NULL DEFAULT '',
    phone           VARCHAR(15)  NOT NULL,
    email           VARCHAR(254) NOT NULL DEFAULT '',
    address         TEXT NOT NULL DEFAULT '',
    gstin           VARCHAR(15)  NOT NULL DEFAULT '',
    area_id         BIGINT REFERENCES areas(id),
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_by      BIGINT REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE customers (
    id               BIGSERIAL PRIMARY KEY,
    name             VARCHAR(150) NOT NULL,
    phone            VARCHAR(15)  NOT NULL,
    address          TEXT NOT NULL DEFAULT '',
    area_id          BIGINT NOT NULL REFERENCES areas(id),
    credit_limit     NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
    opening_balance  NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
    is_active        BOOLEAN NOT NULL DEFAULT TRUE,
    created_by       BIGINT REFERENCES users(id),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_customers_area_name ON customers(area_id, name);
CREATE INDEX ix_customers_phone ON customers(phone);

CREATE TABLE categories (
    id    SERIAL PRIMARY KEY,
    name  VARCHAR(100) NOT NULL UNIQUE
);

CREATE TABLE units (
    id      SERIAL PRIMARY KEY,
    name    VARCHAR(30) NOT NULL UNIQUE,
    symbol  VARCHAR(10) NOT NULL UNIQUE
);

CREATE TABLE products (
    id             BIGSERIAL PRIMARY KEY,
    name           VARCHAR(150) NOT NULL,
    sku            VARCHAR(40)  NOT NULL UNIQUE,
    category_id    INTEGER REFERENCES categories(id),
    unit_id        INTEGER NOT NULL REFERENCES units(id),
    hsn_code       VARCHAR(10) NOT NULL DEFAULT '',
    reorder_level  NUMERIC(12,3) NOT NULL DEFAULT 0,
    is_active      BOOLEAN NOT NULL DEFAULT TRUE,
    created_by     BIGINT REFERENCES users(id),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Assets ----------
CREATE TABLE asset_categories (
    id    SERIAL PRIMARY KEY,
    name  VARCHAR(80) NOT NULL UNIQUE
);

CREATE TABLE assets (
    id                   BIGSERIAL PRIMARY KEY,
    asset_name           VARCHAR(150) NOT NULL,
    asset_code           VARCHAR(40)  NOT NULL UNIQUE,
    category_id          INTEGER NOT NULL REFERENCES asset_categories(id),
    area_id              BIGINT NOT NULL REFERENCES areas(id),
    purchase_date        DATE NOT NULL,
    purchase_cost        NUMERIC(14,2) NOT NULL DEFAULT 0,
    vendor               VARCHAR(150) NOT NULL DEFAULT '',
    serial_number        VARCHAR(80)  NOT NULL DEFAULT '',
    assigned_to          BIGINT REFERENCES users(id),
    location             VARCHAR(150) NOT NULL DEFAULT '',
    status               VARCHAR(12) NOT NULL DEFAULT 'ACTIVE'
                         CHECK (status IN ('ACTIVE','IN_REPAIR','DAMAGED','LOST','DISPOSED')),
    notes                TEXT NOT NULL DEFAULT '',
    under_warranty       BOOLEAN NOT NULL DEFAULT FALSE,
    warranty_start_date  DATE,
    warranty_end_date    DATE,
    is_deleted           BOOLEAN NOT NULL DEFAULT FALSE,
    created_by           BIGINT REFERENCES users(id),
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (NOT under_warranty OR warranty_end_date IS NOT NULL),
    CHECK (warranty_start_date IS NULL OR warranty_end_date IS NULL OR warranty_end_date >= warranty_start_date)
);
CREATE INDEX ix_assets_area_status ON assets(area_id, status);
CREATE INDEX ix_assets_warranty_end ON assets(warranty_end_date) WHERE under_warranty;

CREATE TABLE asset_repairs (
    id                   BIGSERIAL PRIMARY KEY,
    asset_id             BIGINT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    repair_date          DATE NOT NULL,
    issue                TEXT NOT NULL,
    cost                 NUMERIC(14,2) NOT NULL DEFAULT 0,
    repaired_by          VARCHAR(150) NOT NULL DEFAULT '',
    covered_by_warranty  BOOLEAN NOT NULL DEFAULT FALSE,
    created_by           BIGINT REFERENCES users(id),
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE asset_attachments (
    id          BIGSERIAL PRIMARY KEY,
    asset_id    BIGINT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    kind        VARCHAR(10) NOT NULL CHECK (kind IN ('BILL','WARRANTY','PHOTO')),
    file_path   VARCHAR(255) NOT NULL,
    created_by  BIGINT REFERENCES users(id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Document numbering ----------
CREATE TABLE document_sequences (
    prefix      VARCHAR(10) NOT NULL,
    area_code   VARCHAR(20) NOT NULL,
    yyyymm      CHAR(6)     NOT NULL,
    last_value  INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (prefix, area_code, yyyymm)
);

-- ---------- Purchases ----------
CREATE TABLE purchases (
    id               BIGSERIAL PRIMARY KEY,
    purchase_number  VARCHAR(40) NOT NULL UNIQUE,
    purchase_date    DATE NOT NULL,
    area_id          BIGINT NOT NULL REFERENCES areas(id),
    distributor_id   BIGINT NOT NULL REFERENCES distributors(id),
    bill_number      VARCHAR(50) NOT NULL DEFAULT '',
    payment_status   VARCHAR(8) NOT NULL DEFAULT 'UNPAID' CHECK (payment_status IN ('PAID','PARTIAL','UNPAID')),
    amount_paid      NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
    notes            TEXT NOT NULL DEFAULT '',
    sub_total        NUMERIC(14,2) NOT NULL DEFAULT 0,
    discount_total   NUMERIC(14,2) NOT NULL DEFAULT 0,
    tax_total        NUMERIC(14,2) NOT NULL DEFAULT 0,
    grand_total      NUMERIC(14,2) NOT NULL DEFAULT 0,
    add_to_stock     BOOLEAN NOT NULL DEFAULT TRUE,     -- the "Add to stock" checkbox
    stock_posted     BOOLEAN NOT NULL DEFAULT FALSE,    -- guards against posting twice
    stock_posted_at  TIMESTAMPTZ,
    is_deleted       BOOLEAN NOT NULL DEFAULT FALSE,
    created_by       BIGINT REFERENCES users(id),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_purchases_area_date ON purchases(area_id, purchase_date);

CREATE TABLE purchase_items (
    id            BIGSERIAL PRIMARY KEY,
    purchase_id   BIGINT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
    product_id    BIGINT NOT NULL REFERENCES products(id),
    quantity      NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
    buying_rate   NUMERIC(14,2) NOT NULL CHECK (buying_rate >= 0),
    discount      NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
    tax_percent   NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (tax_percent BETWEEN 0 AND 100),
    line_total    NUMERIC(14,2) NOT NULL,
    description   VARCHAR(255) NOT NULL DEFAULT '',
    batch_number  VARCHAR(50)  NOT NULL DEFAULT '',
    expiry_date   DATE
);
CREATE INDEX ix_purchase_items_purchase ON purchase_items(purchase_id);

-- ---------- Stock ----------
CREATE TABLE stock (
    id              BIGSERIAL PRIMARY KEY,
    product_id      BIGINT NOT NULL REFERENCES products(id),
    area_id         BIGINT NOT NULL REFERENCES areas(id),
    quantity        NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (quantity >= 0),   -- never negative
    buying_rate     NUMERIC(14,2) NOT NULL DEFAULT 0,                          -- weighted average cost
    pricing_method  VARCHAR(10) NOT NULL DEFAULT 'FIXED' CHECK (pricing_method IN ('FIXED','PERCENTAGE')),
    markup_percent  NUMERIC(6,2)  NOT NULL DEFAULT 0 CHECK (markup_percent >= 0),
    selling_rate    NUMERIC(14,2) NOT NULL DEFAULT 0,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (product_id, area_id)
);

-- Immutable stock ledger. stock.quantity always equals SUM(quantity) per product+area.
CREATE TABLE stock_movements (
    id             BIGSERIAL PRIMARY KEY,
    product_id     BIGINT NOT NULL REFERENCES products(id),
    area_id        BIGINT NOT NULL REFERENCES areas(id),
    movement_type  VARCHAR(12) NOT NULL CHECK (movement_type IN
                   ('PURCHASE','OPENING','SALE','SALE_RETURN','DAMAGE','ADJUSTMENT','SETTLEMENT')),
    quantity       NUMERIC(12,3) NOT NULL CHECK (quantity <> 0),   -- signed: + in, - out
    unit_cost      NUMERIC(14,2) NOT NULL,                          -- for COGS / profit
    movement_date  DATE NOT NULL,
    reason         VARCHAR(255) NOT NULL DEFAULT '',
    ref_type       VARCHAR(30)  NOT NULL DEFAULT '',
    ref_id         BIGINT,
    created_by     BIGINT REFERENCES users(id),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_stock_mv_area_product_date ON stock_movements(area_id, product_id, movement_date);
CREATE INDEX ix_stock_mv_ref ON stock_movements(ref_type, ref_id);

-- ---------- Sales & udhar ----------
CREATE TABLE sales (
    id              BIGSERIAL PRIMARY KEY,
    invoice_number  VARCHAR(40) NOT NULL UNIQUE,
    sale_date       DATE NOT NULL,
    area_id         BIGINT NOT NULL REFERENCES areas(id),
    customer_id     BIGINT REFERENCES customers(id),              -- NULL = walk-in
    salesperson_id  BIGINT NOT NULL REFERENCES users(id),
    payment_mode    VARCHAR(6) NOT NULL CHECK (payment_mode IN ('CASH','UPI','BANK','UDHAR','MIXED')),
    sub_total       NUMERIC(14,2) NOT NULL DEFAULT 0,
    discount_total  NUMERIC(14,2) NOT NULL DEFAULT 0,
    grand_total     NUMERIC(14,2) NOT NULL DEFAULT 0,
    amount_paid     NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
    udhar_amount    NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (udhar_amount >= 0),
    cost_total      NUMERIC(14,2) NOT NULL DEFAULT 0,             -- COGS snapshot
    notes           TEXT NOT NULL DEFAULT '',
    is_deleted      BOOLEAN NOT NULL DEFAULT FALSE,
    created_by      BIGINT REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT walkin_no_udhar CHECK (customer_id IS NOT NULL OR udhar_amount = 0)
);
CREATE INDEX ix_sales_area_date ON sales(area_id, sale_date);
CREATE INDEX ix_sales_customer_date ON sales(customer_id, sale_date);

CREATE TABLE sale_items (
    id            BIGSERIAL PRIMARY KEY,
    sale_id       BIGINT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    product_id    BIGINT NOT NULL REFERENCES products(id),
    quantity      NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
    selling_rate  NUMERIC(14,2) NOT NULL CHECK (selling_rate >= 0),
    discount      NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
    line_total    NUMERIC(14,2) NOT NULL,
    unit_cost     NUMERIC(14,2) NOT NULL,       -- buying rate at time of sale
    UNIQUE (sale_id, product_id)
);

CREATE TABLE sale_returns (
    id            BIGSERIAL PRIMARY KEY,
    sale_id       BIGINT NOT NULL REFERENCES sales(id),
    area_id       BIGINT NOT NULL REFERENCES areas(id),
    return_date   DATE NOT NULL,
    reason        VARCHAR(255) NOT NULL,
    total_amount  NUMERIC(14,2) NOT NULL DEFAULT 0,
    refund_paid   NUMERIC(14,2) NOT NULL DEFAULT 0,
    created_by    BIGINT REFERENCES users(id),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_sale_returns_area_date ON sale_returns(area_id, return_date);

CREATE TABLE sale_return_items (
    id              BIGSERIAL PRIMARY KEY,
    sale_return_id  BIGINT NOT NULL REFERENCES sale_returns(id) ON DELETE CASCADE,
    sale_item_id    BIGINT NOT NULL REFERENCES sale_items(id),
    quantity        NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
    amount          NUMERIC(14,2) NOT NULL
);

CREATE TABLE payments (
    id            BIGSERIAL PRIMARY KEY,
    customer_id   BIGINT NOT NULL REFERENCES customers(id),
    area_id       BIGINT NOT NULL REFERENCES areas(id),
    payment_date  DATE NOT NULL,
    amount        NUMERIC(14,2) NOT NULL CHECK (amount > 0),
    mode          VARCHAR(6) NOT NULL CHECK (mode IN ('CASH','UPI','BANK')),
    collected_by  BIGINT NOT NULL REFERENCES users(id),
    remarks       VARCHAR(255) NOT NULL DEFAULT '',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_payments_area_date ON payments(area_id, payment_date);

-- Udhar ledger: balance = SUM(debit) - SUM(credit)
CREATE TABLE customer_ledger (
    id          BIGSERIAL PRIMARY KEY,
    customer_id BIGINT NOT NULL REFERENCES customers(id),
    area_id     BIGINT NOT NULL REFERENCES areas(id),
    entry_date  DATE NOT NULL,
    entry_type  VARCHAR(10) NOT NULL CHECK (entry_type IN ('OPENING','SALE','PAYMENT','RETURN','ADJUSTMENT')),
    debit       NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
    credit      NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
    ref_type    VARCHAR(30) NOT NULL DEFAULT '',
    ref_id      BIGINT,
    narration   VARCHAR(255) NOT NULL DEFAULT '',
    created_by  BIGINT REFERENCES users(id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_ledger_customer_date ON customer_ledger(customer_id, entry_date);
CREATE INDEX ix_ledger_area_date ON customer_ledger(area_id, entry_date);

-- ---------- Monthly settlement ----------
CREATE TABLE settlements (
    id               BIGSERIAL PRIMARY KEY,
    area_id          BIGINT NOT NULL REFERENCES areas(id),
    period           DATE NOT NULL CHECK (EXTRACT(DAY FROM period) = 1),   -- first day of month
    user_id          BIGINT REFERENCES users(id),                          -- optional per salesperson/driver
    status           VARCHAR(10) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SUBMITTED','APPROVED')),
    total_sales      NUMERIC(14,2) NOT NULL DEFAULT 0,
    cash_collected   NUMERIC(14,2) NOT NULL DEFAULT 0,
    udhar_given      NUMERIC(14,2) NOT NULL DEFAULT 0,
    udhar_collected  NUMERIC(14,2) NOT NULL DEFAULT 0,
    refunds_paid     NUMERIC(14,2) NOT NULL DEFAULT 0,
    expected_cash    NUMERIC(14,2) NOT NULL DEFAULT 0,
    actual_cash      NUMERIC(14,2) NOT NULL DEFAULT 0,
    cash_difference  NUMERIC(14,2) NOT NULL DEFAULT 0,
    remarks          TEXT NOT NULL DEFAULT '',
    submitted_by     BIGINT REFERENCES users(id),
    submitted_at     TIMESTAMPTZ,
    approved_by      BIGINT REFERENCES users(id),
    approved_at      TIMESTAMPTZ,
    created_by       BIGINT REFERENCES users(id),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_settlement_area_period_user ON settlements(area_id, period, COALESCE(user_id, 0));

CREATE TABLE settlement_stock_counts (
    id             BIGSERIAL PRIMARY KEY,
    settlement_id  BIGINT NOT NULL REFERENCES settlements(id) ON DELETE CASCADE,
    product_id     BIGINT NOT NULL REFERENCES products(id),
    expected_qty   NUMERIC(12,3) NOT NULL,
    actual_qty     NUMERIC(12,3) NOT NULL CHECK (actual_qty >= 0),
    unit_cost      NUMERIC(14,2) NOT NULL,
    UNIQUE (settlement_id, product_id)
);

CREATE TABLE settlement_adjustments (
    id             BIGSERIAL PRIMARY KEY,
    settlement_id  BIGINT NOT NULL REFERENCES settlements(id) ON DELETE CASCADE,
    reason         VARCHAR(10) NOT NULL CHECK (reason IN ('SHORTAGE','EXCESS','DAMAGE','WRITE_OFF','ROUNDING','OTHER')),
    amount         NUMERIC(14,2) NOT NULL,     -- signed: - loss, + gain
    customer_id    BIGINT REFERENCES customers(id),
    note           VARCHAR(255) NOT NULL,
    created_by     BIGINT REFERENCES users(id),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (reason <> 'WRITE_OFF' OR (customer_id IS NOT NULL AND amount < 0))
);

CREATE TABLE period_locks (
    area_id        BIGINT NOT NULL REFERENCES areas(id),
    period         DATE NOT NULL,
    is_locked      BOOLEAN NOT NULL DEFAULT TRUE,
    locked_by      BIGINT REFERENCES users(id),
    locked_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    unlocked_by    BIGINT REFERENCES users(id),
    unlocked_at    TIMESTAMPTZ,
    unlock_reason  VARCHAR(255) NOT NULL DEFAULT '',
    PRIMARY KEY (area_id, period)
);

-- ---------- Audit ----------
CREATE TABLE audit_log (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT REFERENCES users(id),
    action      VARCHAR(15) NOT NULL,
    entity      VARCHAR(60) NOT NULL,
    entity_id   VARCHAR(40) NOT NULL DEFAULT '',
    area_id     BIGINT REFERENCES areas(id),
    changes     JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip_address  INET,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_audit_entity ON audit_log(entity, entity_id);
CREATE INDEX ix_audit_time ON audit_log(created_at DESC);
