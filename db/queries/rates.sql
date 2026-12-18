-- Rate cards. The calculation (one place, used by every query below):
--   wastage_amount = buy_rate x wastage_percent / 100
--   total_cost     = buy_rate + wastage_amount + packing_charge + delivery_charge
--   profit         = sell_rate - total_cost                      (per unit)
--   margin_percent = profit / sell_rate x 100                    (share of the selling price)
--   markup_percent = profit / total_cost x 100                   (return on cost)
-- Each money figure is rounded to paise first, so the screen's lines always add up exactly.

-- name: list_rates
SELECT x.*, count(*) OVER () AS total_count
FROM (
    SELECT r.*, p.name AS product_name, p.sku, u.symbol AS unit_symbol, c.name AS category_name,
           c2.wastage_amount, c2.total_cost, r.sell_rate - c2.total_cost AS profit,
           CASE WHEN r.sell_rate > 0 THEN round((r.sell_rate - c2.total_cost) / r.sell_rate * 100, 2) END AS margin_percent,
           CASE WHEN c2.total_cost > 0 THEN round((r.sell_rate - c2.total_cost) / c2.total_cost * 100, 2) END AS markup_percent
    FROM product_rates r
    JOIN products p ON p.id = r.product_id
    JOIN units u ON u.id = p.unit_id
    LEFT JOIN categories c ON c.id = p.category_id
    CROSS JOIN LATERAL (
        SELECT round(r.buy_rate * r.wastage_percent / 100, 2) AS wastage_amount,
               r.buy_rate + round(r.buy_rate * r.wastage_percent / 100, 2) + r.packing_charge + r.delivery_charge AS total_cost
    ) c2
    WHERE (%(q)s::TEXT IS NULL OR p.name ILIKE '%%' || %(q)s || '%%' OR p.sku ILIKE '%%' || %(q)s || '%%')
      AND (%(category_id)s::INT IS NULL OR p.category_id = %(category_id)s)
) x
WHERE (%(loss_only)s::BOOLEAN IS NULL OR (x.profit < 0) = %(loss_only)s)
ORDER BY x.product_name, x.id
LIMIT %(limit)s OFFSET %(offset)s;

-- name: get_rate
SELECT r.*, p.name AS product_name, p.sku, u.symbol AS unit_symbol, c.name AS category_name,
       c2.wastage_amount, c2.total_cost, r.sell_rate - c2.total_cost AS profit,
       CASE WHEN r.sell_rate > 0 THEN round((r.sell_rate - c2.total_cost) / r.sell_rate * 100, 2) END AS margin_percent,
       CASE WHEN c2.total_cost > 0 THEN round((r.sell_rate - c2.total_cost) / c2.total_cost * 100, 2) END AS markup_percent
FROM product_rates r
JOIN products p ON p.id = r.product_id
JOIN units u ON u.id = p.unit_id
LEFT JOIN categories c ON c.id = p.category_id
CROSS JOIN LATERAL (
    SELECT round(r.buy_rate * r.wastage_percent / 100, 2) AS wastage_amount,
           r.buy_rate + round(r.buy_rate * r.wastage_percent / 100, 2) + r.packing_charge + r.delivery_charge AS total_cost
) c2
WHERE r.id = %(id)s;

-- name: rate_for_product
SELECT id FROM product_rates WHERE product_id = %(product_id)s;

-- name: insert_rate
INSERT INTO product_rates (product_id, buy_rate, sell_rate, wastage_percent, packing_charge, delivery_charge, notes,
                           created_by, updated_by)
VALUES (%(product_id)s, %(buy_rate)s, %(sell_rate)s, %(wastage_percent)s, %(packing_charge)s, %(delivery_charge)s,
        %(notes)s, %(user_id)s, %(user_id)s)
RETURNING id;

-- name: update_rate
UPDATE product_rates
SET buy_rate = %(buy_rate)s, sell_rate = %(sell_rate)s, wastage_percent = %(wastage_percent)s,
    packing_charge = %(packing_charge)s, delivery_charge = %(delivery_charge)s, notes = %(notes)s,
    updated_by = %(user_id)s, updated_at = now()
WHERE id = %(id)s
RETURNING id;

-- name: delete_rate
DELETE FROM product_rates WHERE id = %(id)s RETURNING id, product_id;
