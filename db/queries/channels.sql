-- Sales channels (door to door / wholesale / online): settings, per-product rate and MOQ, and the billing catalog.

-- name: list_channels
SELECT * FROM sales_channels ORDER BY sort_order;

-- name: get_channel
SELECT * FROM sales_channels WHERE code = %(code)s;

-- name: update_channel
UPDATE sales_channels SET min_order_value = %(min_order_value)s, allow_udhar = %(allow_udhar)s,
       is_active = %(is_active)s, updated_at = now()
WHERE code = %(code)s RETURNING *;

-- name: get_channel_rate
SELECT sell_rate, min_qty FROM product_channel_rates WHERE product_id = %(product_id)s AND channel = %(channel)s;

-- name: list_channel_rates
-- One row per product with its three channel rates side by side, plus the cost it has to beat.
SELECT x.*, count(*) OVER () AS total_count
FROM (
    SELECT p.id AS product_id, p.name AS product_name, p.sku, u.symbol AS unit_symbol, c.name AS category_name,
           p.parent_product_id, p.pack_weight,
           COALESCE((SELECT s.buying_rate FROM stock s WHERE s.product_id = p.id AND s.area_id = (SELECT id FROM areas WHERE is_master)), 0)
               AS master_cost,
           COALESCE((SELECT r.buy_rate + round(r.buy_rate * r.wastage_percent / 100, 2) + r.packing_charge + r.delivery_charge
                     FROM product_rates r WHERE r.product_id = p.id), 0) AS rate_card_cost,
           MAX(cr.sell_rate) FILTER (WHERE cr.channel = 'DOOR_TO_DOOR') AS d2d_rate,
           MAX(cr.min_qty)   FILTER (WHERE cr.channel = 'DOOR_TO_DOOR') AS d2d_moq,
           MAX(cr.sell_rate) FILTER (WHERE cr.channel = 'WHOLESALE')    AS wholesale_rate,
           MAX(cr.min_qty)   FILTER (WHERE cr.channel = 'WHOLESALE')    AS wholesale_moq,
           MAX(cr.sell_rate) FILTER (WHERE cr.channel = 'ONLINE')       AS online_rate,
           MAX(cr.min_qty)   FILTER (WHERE cr.channel = 'ONLINE')       AS online_moq
    FROM products p
    JOIN units u ON u.id = p.unit_id
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN product_channel_rates cr ON cr.product_id = p.id
    WHERE p.is_active
      AND (%(q)s::TEXT IS NULL OR p.name ILIKE '%%' || %(q)s || '%%' OR p.sku ILIKE '%%' || %(q)s || '%%')
      AND (%(kind)s::TEXT IS NULL OR (%(kind)s = 'PACK' AND p.parent_product_id IS NOT NULL)
           OR (%(kind)s = 'BULK' AND p.parent_product_id IS NULL))
    GROUP BY p.id, u.symbol, c.name
) x
WHERE NOT %(missing_only)s OR (x.d2d_rate IS NULL OR x.wholesale_rate IS NULL OR x.online_rate IS NULL)
ORDER BY x.product_name, x.product_id
LIMIT %(limit)s OFFSET %(offset)s;

-- name: upsert_channel_rate
INSERT INTO product_channel_rates (product_id, channel, sell_rate, min_qty, updated_by)
VALUES (%(product_id)s, %(channel)s, %(sell_rate)s, %(min_qty)s, %(user_id)s)
ON CONFLICT (product_id, channel)
DO UPDATE SET sell_rate = EXCLUDED.sell_rate, min_qty = EXCLUDED.min_qty, updated_by = EXCLUDED.updated_by, updated_at = now()
RETURNING id;

-- name: delete_channel_rate
DELETE FROM product_channel_rates WHERE product_id = %(product_id)s AND channel = %(channel)s;

-- name: sales_catalog
-- What can be billed right now: in-stock products of the chosen stock area with the price and MOQ of the chosen channel.
-- Door to door: the area's own Stock price wins, the channel rate is the fallback. Wholesale / online: the channel rate.
SELECT p.id AS product_id, p.name AS product_name, p.sku, u.symbol AS unit, p.parent_product_id, p.pack_weight,
       s.quantity,
       CASE WHEN %(channel)s = 'DOOR_TO_DOOR' THEN COALESCE(NULLIF(s.selling_rate, 0), cr.sell_rate) ELSE cr.sell_rate END AS rate,
       COALESCE(cr.min_qty, 0.001) AS min_qty
FROM stock s
JOIN products p ON p.id = s.product_id AND p.is_active
JOIN units u ON u.id = p.unit_id
LEFT JOIN product_channel_rates cr ON cr.product_id = p.id AND cr.channel = %(channel)s
WHERE s.area_id = %(area_id)s AND s.quantity > 0
  AND (%(q)s::TEXT IS NULL OR p.name ILIKE '%%' || %(q)s || '%%' OR p.sku ILIKE '%%' || %(q)s || '%%')
ORDER BY p.name;
