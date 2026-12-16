-- Master stock, packing and dispatch. Master stock lives in the hidden master area (areas.is_master).

-- name: master_area_id
SELECT id FROM areas WHERE is_master;

-- name: list_packable
-- Bulk products that have pack products, with their packs (for the packing form).
SELECT b.id AS source_id, b.name AS source_name, b.sku AS source_sku,
       p.id AS pack_id, p.name AS pack_name, p.sku AS pack_sku, p.pack_weight,
       COALESCE(s.quantity, 0) AS bulk_available, COALESCE(s.buying_rate, 0) AS bulk_cost
FROM products p
JOIN products b ON b.id = p.parent_product_id
LEFT JOIN stock s ON s.product_id = b.id AND s.area_id = (SELECT id FROM areas WHERE is_master)
WHERE p.is_active AND b.is_active
ORDER BY b.name, p.pack_weight;

-- name: insert_packing_run
INSERT INTO packing_runs (run_number, run_date, source_product_id, pack_product_id, packs, kg_packed, wastage_kg,
                          material_cost_per_pack, bulk_unit_cost, pack_unit_cost, notes, created_by)
VALUES (fn_next_doc_number('PCK', (SELECT id FROM areas WHERE is_master), %(run_date)s), %(run_date)s,
        %(source_product_id)s, %(pack_product_id)s, %(packs)s, %(kg_packed)s, %(wastage_kg)s,
        %(material_cost_per_pack)s, %(bulk_unit_cost)s, %(pack_unit_cost)s, %(notes)s, %(user_id)s)
RETURNING id, run_number;

-- name: list_packing_runs
SELECT r.*, s.name AS source_name, p.name AS pack_name, p.sku AS pack_sku, u.full_name AS created_by_name,
       round(r.packs * r.pack_unit_cost, 2) AS total_cost, count(*) OVER () AS total_count
FROM packing_runs r
JOIN products s ON s.id = r.source_product_id
JOIN products p ON p.id = r.pack_product_id
LEFT JOIN users u ON u.id = r.created_by
WHERE (%(product_id)s::BIGINT IS NULL OR r.source_product_id = %(product_id)s OR r.pack_product_id = %(product_id)s)
  AND (%(date_from)s::DATE IS NULL OR r.run_date >= %(date_from)s)
  AND (%(date_to)s::DATE IS NULL OR r.run_date <= %(date_to)s)
ORDER BY r.run_date DESC, r.id DESC
LIMIT %(limit)s OFFSET %(offset)s;

-- name: insert_dispatch
INSERT INTO stock_dispatches (dispatch_number, dispatch_date, area_id, notes, created_by)
VALUES (fn_next_doc_number('DSP', %(area_id)s, %(dispatch_date)s), %(dispatch_date)s, %(area_id)s, %(notes)s, %(user_id)s)
RETURNING id, dispatch_number;

-- name: insert_dispatch_item
INSERT INTO stock_dispatch_items (dispatch_id, product_id, quantity, unit_cost)
VALUES (%(dispatch_id)s, %(product_id)s, %(quantity)s, %(unit_cost)s);

-- name: set_dispatch_total
UPDATE stock_dispatches SET total_cost = %(total)s WHERE id = %(id)s;

-- name: apply_rate_card
-- A product that just arrived in an area without a selling price gets the sell rate of its Rates card (FIXED).
UPDATE stock s SET pricing_method = 'FIXED', selling_rate = r.sell_rate, updated_at = now()
FROM product_rates r
WHERE r.product_id = s.product_id AND s.product_id = %(product_id)s AND s.area_id = %(area_id)s
  AND s.selling_rate = 0 AND r.sell_rate > 0;

-- name: list_dispatches
SELECT d.*, a.name AS area_name, a.code AS area_code, u.full_name AS created_by_name,
       (SELECT count(*) FROM stock_dispatch_items i WHERE i.dispatch_id = d.id) AS item_count,
       count(*) OVER () AS total_count
FROM stock_dispatches d
JOIN areas a ON a.id = d.area_id
LEFT JOIN users u ON u.id = d.created_by
WHERE d.area_id = ANY(%(area_ids)s)
  AND (%(date_from)s::DATE IS NULL OR d.dispatch_date >= %(date_from)s)
  AND (%(date_to)s::DATE IS NULL OR d.dispatch_date <= %(date_to)s)
ORDER BY d.dispatch_date DESC, d.id DESC
LIMIT %(limit)s OFFSET %(offset)s;

-- name: get_dispatch
SELECT d.*, a.name AS area_name, a.code AS area_code, u.full_name AS created_by_name
FROM stock_dispatches d JOIN areas a ON a.id = d.area_id LEFT JOIN users u ON u.id = d.created_by
WHERE d.id = %(id)s AND d.area_id = ANY(%(area_ids)s);

-- name: get_dispatch_items
SELECT i.*, p.name AS product_name, p.sku, u.symbol AS unit, round(i.quantity * i.unit_cost, 2) AS line_total
FROM stock_dispatch_items i JOIN products p ON p.id = i.product_id JOIN units u ON u.id = p.unit_id
WHERE i.dispatch_id = %(dispatch_id)s ORDER BY p.name;
