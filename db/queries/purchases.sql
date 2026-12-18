-- Purchases. Totals are always recomputed on the server.

-- name: list_purchases
SELECT p.id, p.purchase_number, p.purchase_date, p.area_id, a.name AS area_name, p.distributor_id,
       d.name AS distributor_name, d.supplier_type, p.bill_number, p.payment_status, p.amount_paid, p.grand_total,
       p.grand_total - p.amount_paid AS balance_due,
       p.add_to_stock, p.stock_posted, p.created_at, count(*) OVER () AS total_count
FROM purchases p
JOIN areas a ON a.id = p.area_id
JOIN distributors d ON d.id = p.distributor_id
WHERE NOT p.is_deleted
  AND p.area_id = ANY(%(area_ids)s)
  AND (%(q)s::TEXT IS NULL OR p.purchase_number ILIKE '%%' || %(q)s || '%%' OR p.bill_number ILIKE '%%' || %(q)s || '%%'
       OR d.name ILIKE '%%' || %(q)s || '%%')
  AND (%(distributor_id)s::BIGINT IS NULL OR p.distributor_id = %(distributor_id)s)
  AND (%(stock_posted)s::BOOLEAN IS NULL OR p.stock_posted = %(stock_posted)s)
  AND (%(payment_status)s::TEXT IS NULL OR p.payment_status = %(payment_status)s)
  AND (%(supplier_type)s::TEXT IS NULL OR d.supplier_type = %(supplier_type)s)
  AND (%(date_from)s::DATE IS NULL OR p.purchase_date >= %(date_from)s)
  AND (%(date_to)s::DATE IS NULL OR p.purchase_date <= %(date_to)s)
ORDER BY p.purchase_date DESC, p.id DESC
LIMIT %(limit)s OFFSET %(offset)s;

-- name: get_purchase
SELECT p.*, p.grand_total - p.amount_paid AS balance_due, a.name AS area_name, d.name AS distributor_name, d.supplier_type
FROM purchases p JOIN areas a ON a.id = p.area_id JOIN distributors d ON d.id = p.distributor_id
WHERE p.id = %(id)s AND NOT p.is_deleted AND p.area_id = ANY(%(area_ids)s);

-- name: get_purchase_items
SELECT i.*, pr.name AS product_name, u.symbol AS unit
FROM purchase_items i JOIN products pr ON pr.id = i.product_id JOIN units u ON u.id = pr.unit_id
WHERE i.purchase_id = %(purchase_id)s ORDER BY i.id;

-- name: lock_purchase
SELECT id, area_id, purchase_date, purchase_number, stock_posted FROM purchases
WHERE id = %(id)s AND NOT is_deleted FOR UPDATE;

-- name: insert_purchase
INSERT INTO purchases (purchase_number, purchase_date, area_id, distributor_id, bill_number, amount_paid,
                       notes, add_to_stock, created_by)
VALUES (fn_next_doc_number('PUR', %(area_id)s, %(purchase_date)s), %(purchase_date)s, %(area_id)s,
        %(distributor_id)s, %(bill_number)s, %(amount_paid)s, %(notes)s, %(add_to_stock)s, %(user_id)s)
RETURNING id, purchase_number;

-- name: insert_purchase_item
INSERT INTO purchase_items (purchase_id, product_id, quantity, buying_rate, discount, tax_percent, line_total,
                            description, batch_number, expiry_date)
VALUES (%(purchase_id)s, %(product_id)s, %(quantity)s, %(buying_rate)s, %(discount)s, %(tax_percent)s,
        %(line_total)s, %(description)s, %(batch_number)s, %(expiry_date)s);

-- name: update_purchase_totals
UPDATE purchases
SET sub_total = %(sub_total)s, discount_total = %(discount_total)s, tax_total = %(tax_total)s,
    grand_total = %(grand_total)s,
    payment_status = CASE WHEN amount_paid <= 0 THEN 'UNPAID'
                          WHEN amount_paid >= %(grand_total)s THEN 'PAID' ELSE 'PARTIAL' END
WHERE id = %(id)s;

-- name: post_purchase_items_to_stock
-- Landed unit cost = line total (after discount, incl. tax) / quantity
SELECT m.movement_id
FROM purchases p
JOIN purchase_items i ON i.purchase_id = p.id
CROSS JOIN LATERAL fn_post_stock_movement(
    i.product_id, p.area_id, i.quantity, 'PURCHASE', p.purchase_date, %(user_id)s,
    i.line_total / i.quantity, 'Purchase ' || p.purchase_number, 'purchase', p.id) m
WHERE p.id = %(id)s;

-- name: mark_purchase_posted
UPDATE purchases SET stock_posted = TRUE, add_to_stock = TRUE, stock_posted_at = now() WHERE id = %(id)s;

-- name: paid_so_far
SELECT COALESCE(SUM(amount), 0) FROM purchase_payments WHERE purchase_id = %(id)s;

-- name: delete_purchase_items
DELETE FROM purchase_items WHERE purchase_id = %(purchase_id)s;

-- name: update_purchase_head
UPDATE purchases SET purchase_date = %(purchase_date)s, distributor_id = %(distributor_id)s, bill_number = %(bill_number)s,
       notes = %(notes)s, add_to_stock = %(add_to_stock)s
WHERE id = %(id)s;

-- name: set_purchase_paid
-- amount_paid is always the sum of the payment rows; the status follows it.
UPDATE purchases p
SET amount_paid = x.paid,
    payment_status = CASE WHEN x.paid <= 0 THEN 'UNPAID' WHEN x.paid >= p.grand_total THEN 'PAID' ELSE 'PARTIAL' END
FROM (SELECT COALESCE(SUM(amount), 0) AS paid FROM purchase_payments WHERE purchase_id = %(id)s) x
WHERE p.id = %(id)s
RETURNING p.amount_paid, p.payment_status, p.grand_total;

-- name: insert_purchase_payment
INSERT INTO purchase_payments (purchase_id, payment_date, amount, mode, remarks, created_by)
VALUES (%(purchase_id)s, %(payment_date)s, %(amount)s, %(mode)s, %(remarks)s, %(user_id)s) RETURNING *;

-- name: list_purchase_payments
SELECT pp.*, u.full_name AS created_by_name FROM purchase_payments pp LEFT JOIN users u ON u.id = pp.created_by
WHERE pp.purchase_id = %(purchase_id)s ORDER BY pp.payment_date, pp.id;

-- name: soft_delete_purchase
-- Only a purchase that never reached stock and has no supplier payment recorded against it can go.
UPDATE purchases SET is_deleted = TRUE WHERE id = %(id)s AND NOT stock_posted
  AND NOT EXISTS (SELECT 1 FROM purchase_payments WHERE purchase_id = %(id)s) RETURNING id;
