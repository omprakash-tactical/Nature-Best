-- Monthly settlement: expected vs actual, gap adjustments, approval and month lock.

-- name: list_settlements
SELECT st.*, a.name AS area_name, u.full_name AS user_name, count(*) OVER () AS total_count
FROM settlements st JOIN areas a ON a.id = st.area_id LEFT JOIN users u ON u.id = st.user_id
WHERE st.area_id = ANY(%(area_ids)s)
  AND (%(status)s::TEXT IS NULL OR st.status = %(status)s)
  AND (%(period)s::DATE IS NULL OR st.period = date_trunc('month', %(period)s::DATE)::DATE)
ORDER BY st.period DESC, a.name, st.id
LIMIT %(limit)s OFFSET %(offset)s;

-- name: get_settlement
SELECT st.*, a.name AS area_name, u.full_name AS user_name,
       COALESCE((SELECT SUM(amount) FROM settlement_adjustments WHERE settlement_id = st.id), 0) AS adjustments_total,
       COALESCE((SELECT SUM((actual_qty - expected_qty) * unit_cost) FROM settlement_stock_counts
                 WHERE settlement_id = st.id), 0)::NUMERIC(14,2) AS stock_difference_value,
       EXISTS (SELECT 1 FROM period_locks pl WHERE pl.area_id = st.area_id AND pl.period = st.period
               AND pl.is_locked) AS is_locked
FROM settlements st JOIN areas a ON a.id = st.area_id LEFT JOIN users u ON u.id = st.user_id
WHERE st.id = %(id)s AND st.area_id = ANY(%(area_ids)s);

-- name: lock_settlement
SELECT * FROM settlements WHERE id = %(id)s AND area_id = ANY(%(area_ids)s) FOR UPDATE;

-- name: is_period_locked
SELECT EXISTS (SELECT 1 FROM period_locks WHERE area_id = %(area_id)s
               AND period = date_trunc('month', %(period)s::DATE)::DATE AND is_locked) AS locked;

-- name: insert_settlement
INSERT INTO settlements (area_id, period, user_id, created_by)
VALUES (%(area_id)s, date_trunc('month', %(period)s::DATE)::DATE, %(settlement_user_id)s, %(user_id)s)
RETURNING id;

-- name: recompute_settlement
-- Expected figures for the month (optionally for one salesperson/driver).
-- Expected CASH counts only physical cash: cash received on bills + cash udhar collections - refunds.
-- UPI / bank money is shown separately (digital_collected); it is not in the cash box.
WITH b AS (SELECT period AS d1, (period + INTERVAL '1 month - 1 day')::DATE AS d2, area_id, user_id
           FROM settlements WHERE id = %(id)s),
s AS (SELECT COALESCE(SUM(grand_total), 0) AS total,
             COALESCE(SUM(amount_paid) FILTER (WHERE paid_mode = 'CASH'), 0) AS paid,
             COALESCE(SUM(amount_paid) FILTER (WHERE paid_mode IS DISTINCT FROM 'CASH'), 0) AS digital,
             COALESCE(SUM(udhar_amount), 0) AS udhar
      FROM sales x, b WHERE NOT x.is_deleted AND x.area_id = b.area_id AND x.sale_date BETWEEN b.d1 AND b.d2
        AND (b.user_id IS NULL OR x.salesperson_id = b.user_id)),
p AS (SELECT COALESCE(SUM(amount) FILTER (WHERE mode = 'CASH'), 0) AS collected,
             COALESCE(SUM(amount) FILTER (WHERE mode <> 'CASH'), 0) AS digital
      FROM payments x, b WHERE x.area_id = b.area_id AND x.payment_date BETWEEN b.d1 AND b.d2
        AND (b.user_id IS NULL OR x.collected_by = b.user_id)),
r AS (SELECT COALESCE(SUM(refund_paid), 0) AS refunds
      FROM sale_returns x, b WHERE x.area_id = b.area_id AND x.return_date BETWEEN b.d1 AND b.d2
        AND (b.user_id IS NULL OR x.created_by = b.user_id))
UPDATE settlements st
SET total_sales = s.total, cash_collected = s.paid, udhar_given = s.udhar, udhar_collected = p.collected,
    digital_collected = s.digital + p.digital,
    refunds_paid = r.refunds,
    expected_cash = s.paid + p.collected - r.refunds,
    actual_cash = COALESCE(%(actual_cash)s, st.actual_cash),
    remarks = COALESCE(%(remarks)s, st.remarks),
    cash_difference = COALESCE(%(actual_cash)s, st.actual_cash) - (s.paid + p.collected - r.refunds)
FROM s, p, r
WHERE st.id = %(id)s;

-- name: insert_stock_counts
-- Prefill physical count rows with the system's expected closing stock at month end.
INSERT INTO settlement_stock_counts (settlement_id, product_id, expected_qty, actual_qty, unit_cost)
SELECT st.id, s.product_id,
       COALESCE((SELECT SUM(m.quantity) FROM stock_movements m
                 WHERE m.area_id = st.area_id AND m.product_id = s.product_id
                   AND m.movement_date <= (st.period + INTERVAL '1 month - 1 day')::DATE), 0) AS expected,
       COALESCE((SELECT SUM(m.quantity) FROM stock_movements m
                 WHERE m.area_id = st.area_id AND m.product_id = s.product_id
                   AND m.movement_date <= (st.period + INTERVAL '1 month - 1 day')::DATE), 0),
       s.buying_rate
FROM settlements st JOIN stock s ON s.area_id = st.area_id
WHERE st.id = %(id)s;

-- name: list_stock_counts
SELECT c.*, p.name AS product_name, (c.actual_qty - c.expected_qty) AS difference,
       round((c.actual_qty - c.expected_qty) * c.unit_cost, 2) AS difference_value
FROM settlement_stock_counts c JOIN products p ON p.id = c.product_id
WHERE c.settlement_id = %(settlement_id)s ORDER BY p.name;

-- name: update_stock_count
UPDATE settlement_stock_counts SET actual_qty = %(actual_qty)s
WHERE id = %(id)s AND settlement_id = %(settlement_id)s RETURNING id;

-- name: list_adjustments
SELECT a.*, c.name AS customer_name FROM settlement_adjustments a LEFT JOIN customers c ON c.id = a.customer_id
WHERE a.settlement_id = %(settlement_id)s ORDER BY a.id;

-- name: insert_adjustment
INSERT INTO settlement_adjustments (settlement_id, reason, amount, customer_id, note, created_by)
VALUES (%(settlement_id)s, %(reason)s, %(amount)s, %(customer_id)s, %(note)s, %(user_id)s) RETURNING *;

-- name: delete_adjustment
DELETE FROM settlement_adjustments WHERE id = %(id)s AND settlement_id = %(settlement_id)s RETURNING id;

-- name: submit_settlement
UPDATE settlements SET status = 'SUBMITTED', submitted_by = %(user_id)s, submitted_at = now()
WHERE id = %(id)s AND status = 'DRAFT' RETURNING id;

-- name: post_stock_count_differences
-- On approval: physical count differences become stock corrections dated the last day of the month.
SELECT m.movement_id
FROM settlements st
JOIN settlement_stock_counts c ON c.settlement_id = st.id AND c.actual_qty <> c.expected_qty
CROSS JOIN LATERAL fn_post_stock_movement(
    c.product_id, st.area_id, c.actual_qty - c.expected_qty, 'SETTLEMENT',
    (st.period + INTERVAL '1 month - 1 day')::DATE, %(user_id)s, c.unit_cost,
    'Settlement ' || to_char(st.period, 'Mon YYYY') || ': physical count', 'settlement', st.id, TRUE) m
WHERE st.id = %(id)s;

-- name: post_write_offs
-- On approval: udhar write-offs reduce the customer's balance.
INSERT INTO customer_ledger (customer_id, area_id, entry_date, entry_type, credit, ref_type, ref_id, narration,
                             created_by)
SELECT a.customer_id, st.area_id, (st.period + INTERVAL '1 month - 1 day')::DATE, 'ADJUSTMENT', abs(a.amount),
       'settlement', st.id, 'Write-off: ' || a.note, %(user_id)s
FROM settlement_adjustments a JOIN settlements st ON st.id = a.settlement_id
WHERE st.id = %(id)s AND a.reason = 'WRITE_OFF';

-- name: approve_settlement
UPDATE settlements SET status = 'APPROVED', approved_by = %(user_id)s, approved_at = now()
WHERE id = %(id)s AND status = 'SUBMITTED' RETURNING id, area_id, period, user_id;

-- name: lock_period
INSERT INTO period_locks (area_id, period, is_locked, locked_by)
VALUES (%(area_id)s, %(period)s, TRUE, %(user_id)s)
ON CONFLICT (area_id, period) DO UPDATE
SET is_locked = TRUE, locked_by = EXCLUDED.locked_by, locked_at = now(),
    unlocked_by = NULL, unlocked_at = NULL, unlock_reason = '';

-- name: unlock_period
UPDATE period_locks SET is_locked = FALSE, unlocked_by = %(user_id)s, unlocked_at = now(), unlock_reason = %(reason)s
WHERE area_id = %(area_id)s AND period = %(period)s AND is_locked RETURNING area_id;
