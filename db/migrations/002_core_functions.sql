-- =====================================================================
-- Core business logic that must be atomic and consistent lives here.
-- Business errors are raised with RAISE EXCEPTION (SQLSTATE P0001);
-- the API turns them into HTTP 400 with the message shown to the user.
-- =====================================================================

-- Next document number per prefix/area/month, e.g. INV-PTN-202612-0007 (gap-free, concurrency-safe)
CREATE OR REPLACE FUNCTION fn_next_doc_number(p_prefix TEXT, p_area_id BIGINT, p_date DATE)
RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE
    v_code  TEXT;
    v_ym    TEXT := to_char(p_date, 'YYYYMM');
    v_next  INTEGER;
BEGIN
    SELECT code INTO v_code FROM areas WHERE id = p_area_id;
    IF v_code IS NULL THEN
        RAISE EXCEPTION 'Area % not found', p_area_id;
    END IF;
    INSERT INTO document_sequences (prefix, area_code, yyyymm, last_value)
    VALUES (p_prefix, v_code, v_ym, 1)
    ON CONFLICT (prefix, area_code, yyyymm)
    DO UPDATE SET last_value = document_sequences.last_value + 1
    RETURNING last_value INTO v_next;
    RETURN p_prefix || '-' || v_code || '-' || v_ym || '-' || lpad(v_next::TEXT, 4, '0');
END $$;


-- Block writes dated inside a settled (locked) month
CREATE OR REPLACE FUNCTION fn_ensure_period_open(p_area_id BIGINT, p_date DATE)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM period_locks
               WHERE area_id = p_area_id AND period = date_trunc('month', p_date)::DATE AND is_locked) THEN
        RAISE EXCEPTION '% is settled and locked for this area. Ask an Admin to unlock it first.',
            to_char(p_date, 'FMMonth YYYY');
    END IF;
END $$;


-- Selling rate from pricing method
CREATE OR REPLACE FUNCTION fn_selling_rate(p_method TEXT, p_buying NUMERIC, p_markup NUMERIC, p_fixed NUMERIC)
RETURNS NUMERIC LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN p_method = 'PERCENTAGE'
                THEN round(p_buying * (1 + p_markup / 100), 2)
                ELSE p_fixed END
$$;


-- THE ONLY WAY STOCK CHANGES.
-- p_qty is signed (+ in, - out). Locks the stock row so two sales can't oversell.
-- Inflow updates weighted-average buying rate; outflow is costed at current average (COGS).
CREATE OR REPLACE FUNCTION fn_post_stock_movement(
    p_product_id   BIGINT,
    p_area_id      BIGINT,
    p_qty          NUMERIC,
    p_type         TEXT,
    p_date         DATE,
    p_user_id      BIGINT,
    p_unit_cost    NUMERIC DEFAULT NULL,
    p_reason       TEXT    DEFAULT '',
    p_ref_type     TEXT    DEFAULT '',
    p_ref_id       BIGINT  DEFAULT NULL,
    p_bypass_lock  BOOLEAN DEFAULT FALSE,
    OUT movement_id BIGINT,
    OUT unit_cost   NUMERIC,
    OUT new_qty     NUMERIC
) LANGUAGE plpgsql AS $$
DECLARE
    s       stock%ROWTYPE;
    v_name  TEXT;
    v_cost  NUMERIC;
BEGIN
    IF p_qty = 0 THEN
        RAISE EXCEPTION 'Quantity cannot be zero.';
    END IF;
    IF NOT p_bypass_lock THEN
        PERFORM fn_ensure_period_open(p_area_id, p_date);
    END IF;

    INSERT INTO stock (product_id, area_id) VALUES (p_product_id, p_area_id)
    ON CONFLICT (product_id, area_id) DO NOTHING;
    SELECT * INTO s FROM stock WHERE product_id = p_product_id AND area_id = p_area_id FOR UPDATE;

    new_qty := s.quantity + p_qty;
    IF new_qty < 0 THEN
        SELECT name INTO v_name FROM products WHERE id = p_product_id;
        RAISE EXCEPTION 'Not enough stock for %: available %, needed %.',
            v_name, trim_scale(s.quantity), trim_scale(-p_qty);
    END IF;

    IF p_qty > 0 THEN
        v_cost := COALESCE(p_unit_cost, s.buying_rate);
        IF new_qty > 0 THEN
            s.buying_rate := round((s.quantity * s.buying_rate + p_qty * v_cost) / new_qty, 2);
        END IF;
    ELSE
        v_cost := s.buying_rate;
    END IF;

    UPDATE stock
       SET quantity     = new_qty,
           buying_rate  = s.buying_rate,
           selling_rate = fn_selling_rate(s.pricing_method, s.buying_rate, s.markup_percent, s.selling_rate),
           updated_at   = now()
     WHERE id = s.id;

    INSERT INTO stock_movements (product_id, area_id, movement_type, quantity, unit_cost, movement_date,
                                 reason, ref_type, ref_id, created_by)
    VALUES (p_product_id, p_area_id, p_type, p_qty, round(v_cost, 2), p_date,
            COALESCE(p_reason, ''), COALESCE(p_ref_type, ''), p_ref_id, p_user_id)
    RETURNING id INTO movement_id;

    unit_cost := round(v_cost, 2);
END $$;


-- Customer udhar balance
CREATE OR REPLACE FUNCTION fn_customer_balance(p_customer_id BIGINT)
RETURNS NUMERIC LANGUAGE sql STABLE AS $$
    SELECT COALESCE(SUM(debit - credit), 0)::NUMERIC(14,2) FROM customer_ledger WHERE customer_id = p_customer_id
$$;

CREATE OR REPLACE VIEW v_customer_balance AS
SELECT c.id AS customer_id, c.area_id, COALESCE(SUM(l.debit - l.credit), 0)::NUMERIC(14,2) AS balance
FROM customers c
LEFT JOIN customer_ledger l ON l.customer_id = c.id
GROUP BY c.id, c.area_id;


-- Area ids a user may access (Admin / sees_all_areas → every active area)
CREATE OR REPLACE FUNCTION fn_user_area_ids(p_user_id BIGINT)
RETURNS SETOF BIGINT LANGUAGE sql STABLE AS $$
    SELECT a.id FROM areas a
    WHERE a.is_active AND (
        EXISTS (SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id
                WHERE u.id = p_user_id AND r.sees_all_areas)
        OR a.id IN (SELECT area_id FROM user_areas WHERE user_id = p_user_id)
    )
$$;


-- Ledgers are append-only: block UPDATE / DELETE
CREATE OR REPLACE FUNCTION fn_block_change() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '% rows cannot be changed or deleted.', TG_TABLE_NAME;
END $$;

CREATE TRIGGER trg_stock_movements_immutable BEFORE UPDATE OR DELETE ON stock_movements
    FOR EACH ROW EXECUTE FUNCTION fn_block_change();
CREATE TRIGGER trg_customer_ledger_immutable BEFORE UPDATE OR DELETE ON customer_ledger
    FOR EACH ROW EXECUTE FUNCTION fn_block_change();
CREATE TRIGGER trg_audit_log_immutable BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION fn_block_change();
