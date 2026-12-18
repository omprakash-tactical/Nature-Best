-- Stock balances, pricing and the stock movement ledger.

-- name: list_stock
SELECT s.id, s.product_id, p.name AS product_name, p.sku, u.symbol AS unit, s.area_id, a.name AS area_name,
       p.parent_product_id, p.pack_weight, s.quantity, s.buying_rate, s.pricing_method, s.markup_percent, s.selling_rate,
       round(s.quantity * s.buying_rate, 2) AS stock_value, p.reorder_level,
       (s.quantity < p.reorder_level) AS is_low, s.updated_at,
       count(*) OVER () AS total_count
FROM stock s
JOIN products p ON p.id = s.product_id
JOIN units u ON u.id = p.unit_id
JOIN areas a ON a.id = s.area_id
WHERE s.area_id = ANY(%(area_ids)s)
  AND (%(q)s::TEXT IS NULL OR p.name ILIKE '%%' || %(q)s || '%%' OR p.sku ILIKE '%%' || %(q)s || '%%')
  AND (%(product_id)s::BIGINT IS NULL OR s.product_id = %(product_id)s)
  AND (NOT %(low_only)s OR s.quantity < p.reorder_level)
  AND (NOT %(in_stock_only)s OR s.quantity > 0)
ORDER BY p.name, a.name, s.id
LIMIT %(limit)s OFFSET %(offset)s;

-- name: get_stock
SELECT s.*, p.name AS product_name, p.sku, a.name AS area_name, round(s.quantity * s.buying_rate, 2) AS stock_value
FROM stock s JOIN products p ON p.id = s.product_id JOIN areas a ON a.id = s.area_id
WHERE s.id = %(id)s AND s.area_id = ANY(%(area_ids)s);

-- name: get_stock_for_product
SELECT s.quantity, s.selling_rate, s.buying_rate FROM stock s
WHERE s.product_id = %(product_id)s AND s.area_id = %(area_id)s;

-- name: update_stock_pricing
-- The "Edit" button: FIXED selling rate, or PERCENTAGE markup on the buying rate.
UPDATE stock
SET pricing_method = %(pricing_method)s::TEXT,
    markup_percent = %(markup_percent)s::NUMERIC,
    selling_rate   = fn_selling_rate(%(pricing_method)s::TEXT, buying_rate, %(markup_percent)s::NUMERIC,
                                     %(selling_rate)s::NUMERIC),
    updated_at     = now()
WHERE id = %(id)s
RETURNING id, pricing_method, markup_percent, selling_rate, buying_rate;

-- name: post_movement
SELECT * FROM fn_post_stock_movement(%(product_id)s, %(area_id)s, %(qty)s, %(movement_type)s, %(date)s,
                                     %(user_id)s, %(unit_cost)s, %(reason)s, %(ref_type)s, %(ref_id)s,
                                     %(bypass_lock)s);

-- name: list_movements
SELECT m.*, p.name AS product_name, a.name AS area_name, u.full_name AS created_by_name,
       count(*) OVER () AS total_count
FROM stock_movements m
JOIN products p ON p.id = m.product_id
JOIN areas a ON a.id = m.area_id
LEFT JOIN users u ON u.id = m.created_by
WHERE m.area_id = ANY(%(area_ids)s)
  AND (%(product_id)s::BIGINT IS NULL OR m.product_id = %(product_id)s)
  AND (%(movement_type)s::TEXT IS NULL OR m.movement_type = %(movement_type)s)
  AND (%(date_from)s::DATE IS NULL OR m.movement_date >= %(date_from)s)
  AND (%(date_to)s::DATE IS NULL OR m.movement_date <= %(date_to)s)
ORDER BY m.movement_date DESC, m.id DESC
LIMIT %(limit)s OFFSET %(offset)s;

-- name: stock_reconciliation_errors
-- Health check: stock balance must equal the sum of its movements. Should always return 0 rows.
SELECT s.product_id, s.area_id, s.quantity, COALESCE(SUM(m.quantity), 0) AS ledger_qty
FROM stock s
LEFT JOIN stock_movements m ON m.product_id = s.product_id AND m.area_id = s.area_id
GROUP BY s.id
HAVING s.quantity <> COALESCE(SUM(m.quantity), 0);
