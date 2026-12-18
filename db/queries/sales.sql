-- Sales, returns, udhar (credit) payments and ledger.

-- name: list_sales
SELECT s.id, s.invoice_number, s.sale_date, s.area_id, a.name AS area_name, s.customer_id,
       COALESCE(c.name, 'Walk-in') AS customer_name, s.salesperson_id, u.full_name AS salesperson_name,
       s.payment_mode, s.grand_total, s.amount_paid, s.udhar_amount, s.channel, s.order_ref, s.created_at,
       count(*) OVER () AS total_count
FROM sales s
JOIN areas a ON a.id = s.area_id
JOIN users u ON u.id = s.salesperson_id
LEFT JOIN customers c ON c.id = s.customer_id
WHERE NOT s.is_deleted
  AND s.area_id = ANY(%(area_ids)s)
  AND (%(q)s::TEXT IS NULL OR s.invoice_number ILIKE '%%' || %(q)s || '%%' OR c.name ILIKE '%%' || %(q)s || '%%'
       OR c.phone ILIKE '%%' || %(q)s || '%%')
  AND (%(customer_id)s::BIGINT IS NULL OR s.customer_id = %(customer_id)s)
  AND (%(salesperson_id)s::BIGINT IS NULL OR s.salesperson_id = %(salesperson_id)s)
  AND (%(payment_mode)s::TEXT IS NULL OR s.payment_mode = %(payment_mode)s)
  AND (%(channel)s::TEXT IS NULL OR s.channel = %(channel)s)
  AND (%(date_from)s::DATE IS NULL OR s.sale_date >= %(date_from)s)
  AND (%(date_to)s::DATE IS NULL OR s.sale_date <= %(date_to)s)
ORDER BY s.sale_date DESC, s.id DESC
LIMIT %(limit)s OFFSET %(offset)s;

-- name: get_sale
SELECT s.*, a.name AS area_name, COALESCE(c.name, 'Walk-in') AS customer_name, c.phone AS customer_phone,
       c.address AS customer_address, c.gstin AS customer_gstin, c.customer_type, u.full_name AS salesperson_name,
       ch.name AS channel_name, sa.is_master AS from_master
FROM sales s
JOIN areas a ON a.id = s.area_id
JOIN areas sa ON sa.id = s.stock_area_id
JOIN sales_channels ch ON ch.code = s.channel
JOIN users u ON u.id = s.salesperson_id
LEFT JOIN customers c ON c.id = s.customer_id
WHERE s.id = %(id)s AND NOT s.is_deleted AND s.area_id = ANY(%(area_ids)s);

-- name: get_sale_items
SELECT i.id, i.product_id, p.name AS product_name, un.symbol AS unit, i.quantity, i.selling_rate, i.discount,
       i.line_total,
       i.quantity - COALESCE((SELECT SUM(ri.quantity) FROM sale_return_items ri WHERE ri.sale_item_id = i.id), 0)
           AS returnable_qty
FROM sale_items i JOIN products p ON p.id = i.product_id JOIN units un ON un.id = p.unit_id
WHERE i.sale_id = %(sale_id)s ORDER BY i.id;

-- name: get_customer_for_sale
SELECT id, name, area_id, credit_limit, is_active, customer_type, fn_customer_balance(id) AS balance
FROM customers WHERE id = %(id)s;

-- name: ensure_stock_row
INSERT INTO stock (product_id, area_id) SELECT id, %(area_id)s FROM products WHERE id = %(product_id)s
ON CONFLICT (product_id, area_id) DO NOTHING;

-- name: lock_stock_row
-- Row lock (prevents two sales overselling the same item at the same time)
SELECT s.quantity, s.selling_rate, p.name AS product_name, p.is_active
FROM stock s JOIN products p ON p.id = s.product_id
WHERE s.product_id = %(product_id)s AND s.area_id = %(area_id)s
FOR UPDATE OF s;

-- name: insert_sale
INSERT INTO sales (invoice_number, sale_date, area_id, customer_id, salesperson_id, payment_mode, notes, created_by,
                   channel, order_ref, stock_area_id)
VALUES (fn_next_doc_number('INV', %(area_id)s, %(sale_date)s), %(sale_date)s, %(area_id)s, %(customer_id)s,
        %(salesperson_id)s, %(payment_mode)s, %(notes)s, %(user_id)s, %(channel)s, %(order_ref)s, %(stock_area_id)s)
RETURNING id, invoice_number;

-- name: insert_sale_item
INSERT INTO sale_items (sale_id, product_id, quantity, selling_rate, discount, line_total, unit_cost)
VALUES (%(sale_id)s, %(product_id)s, %(quantity)s, %(selling_rate)s, %(discount)s, %(line_total)s, %(unit_cost)s);

-- name: update_sale_totals
UPDATE sales SET sub_total = %(sub_total)s, discount_total = %(discount_total)s, grand_total = %(grand_total)s,
       amount_paid = %(amount_paid)s, udhar_amount = %(udhar_amount)s, cost_total = %(cost_total)s,
       payment_mode = %(payment_mode)s, paid_mode = %(paid_mode)s
WHERE id = %(id)s;

-- name: insert_ledger_entry
INSERT INTO customer_ledger (customer_id, area_id, entry_date, entry_type, debit, credit, ref_type, ref_id,
                             narration, created_by)
VALUES (%(customer_id)s, %(area_id)s, %(entry_date)s, %(entry_type)s, %(debit)s, %(credit)s, %(ref_type)s,
        %(ref_id)s, %(narration)s, %(user_id)s);

-- ---------- Returns ----------

-- name: lock_sale
SELECT id, area_id, stock_area_id, customer_id, invoice_number FROM sales WHERE id = %(id)s AND NOT is_deleted
  AND area_id = ANY(%(area_ids)s) FOR UPDATE;

-- name: get_returnable_item
SELECT i.id, i.sale_id, i.product_id, p.name AS product_name, i.quantity, i.line_total, i.unit_cost,
       i.quantity - COALESCE((SELECT SUM(ri.quantity) FROM sale_return_items ri WHERE ri.sale_item_id = i.id), 0)
           AS returnable_qty
FROM sale_items i JOIN products p ON p.id = i.product_id
WHERE i.id = %(id)s AND i.sale_id = %(sale_id)s;

-- name: insert_sale_return
INSERT INTO sale_returns (sale_id, area_id, return_date, reason, created_by)
VALUES (%(sale_id)s, %(area_id)s, %(return_date)s, %(reason)s, %(user_id)s) RETURNING id;

-- name: insert_sale_return_item
INSERT INTO sale_return_items (sale_return_id, sale_item_id, quantity, amount)
VALUES (%(sale_return_id)s, %(sale_item_id)s, %(quantity)s, %(amount)s);

-- name: update_sale_return_totals
UPDATE sale_returns SET total_amount = %(total_amount)s, refund_paid = %(refund_paid)s WHERE id = %(id)s
RETURNING *;

-- name: list_sale_returns
SELECT r.*, s.invoice_number, COALESCE(c.name, 'Walk-in') AS customer_name, count(*) OVER () AS total_count
FROM sale_returns r JOIN sales s ON s.id = r.sale_id LEFT JOIN customers c ON c.id = s.customer_id
WHERE r.area_id = ANY(%(area_ids)s)
  AND (%(sale_id)s::BIGINT IS NULL OR r.sale_id = %(sale_id)s)
  AND (%(date_from)s::DATE IS NULL OR r.return_date >= %(date_from)s)
  AND (%(date_to)s::DATE IS NULL OR r.return_date <= %(date_to)s)
ORDER BY r.return_date DESC, r.id DESC
LIMIT %(limit)s OFFSET %(offset)s;

-- ---------- Udhar payments ----------

-- name: insert_payment
INSERT INTO payments (customer_id, area_id, payment_date, amount, mode, collected_by, remarks)
VALUES (%(customer_id)s, %(area_id)s, %(payment_date)s, %(amount)s, %(mode)s, %(user_id)s, %(remarks)s)
RETURNING *;

-- name: list_payments
SELECT p.*, c.name AS customer_name, u.full_name AS collected_by_name, a.name AS area_name,
       count(*) OVER () AS total_count
FROM payments p
JOIN customers c ON c.id = p.customer_id
JOIN users u ON u.id = p.collected_by
JOIN areas a ON a.id = p.area_id
WHERE p.area_id = ANY(%(area_ids)s)
  AND (%(customer_id)s::BIGINT IS NULL OR p.customer_id = %(customer_id)s)
  AND (%(collected_by)s::BIGINT IS NULL OR p.collected_by = %(collected_by)s)
  AND (%(date_from)s::DATE IS NULL OR p.payment_date >= %(date_from)s)
  AND (%(date_to)s::DATE IS NULL OR p.payment_date <= %(date_to)s)
ORDER BY p.payment_date DESC, p.id DESC
LIMIT %(limit)s OFFSET %(offset)s;

-- name: udhar_ageing
-- Outstanding per customer, aged by allocating the balance to the newest debits first
-- (payments are assumed to clear the oldest udhar first).
WITH bal AS (
    SELECT c.id, c.name, c.phone, c.area_id, a.name AS area_name, c.credit_limit, b.balance
    FROM customers c
    JOIN areas a ON a.id = c.area_id
    JOIN v_customer_balance b ON b.customer_id = c.id
    WHERE c.area_id = ANY(%(area_ids)s) AND b.balance > 0
),
debits AS (
    SELECT l.customer_id, l.debit, CURRENT_DATE - l.entry_date AS age_days,
           SUM(l.debit) OVER (PARTITION BY l.customer_id ORDER BY l.entry_date DESC, l.id DESC) AS cum_newest
    FROM customer_ledger l
    WHERE l.debit > 0 AND l.customer_id IN (SELECT id FROM bal)
),
alloc AS (
    SELECT d.customer_id, d.age_days,
           GREATEST(LEAST(d.debit, b.balance - (d.cum_newest - d.debit)), 0) AS outstanding
    FROM debits d JOIN bal b ON b.id = d.customer_id
)
SELECT b.id AS customer_id, b.name AS customer, b.phone, b.area_id, b.area_name, b.credit_limit, b.balance,
       COALESCE(SUM(al.outstanding) FILTER (WHERE al.age_days <= 30), 0)                    AS days_0_30,
       COALESCE(SUM(al.outstanding) FILTER (WHERE al.age_days BETWEEN 31 AND 60), 0)        AS days_31_60,
       COALESCE(SUM(al.outstanding) FILTER (WHERE al.age_days > 60), 0)                     AS days_60_plus
FROM bal b LEFT JOIN alloc al ON al.customer_id = b.id
GROUP BY b.id, b.name, b.phone, b.area_id, b.area_name, b.credit_limit, b.balance
ORDER BY b.balance DESC;
