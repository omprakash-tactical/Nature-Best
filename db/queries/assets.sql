-- Business assets, warranty tracking, repairs, attachments.

-- name: list_asset_categories
SELECT * FROM asset_categories ORDER BY name;

-- name: insert_asset_category
INSERT INTO asset_categories (name) VALUES (%(name)s) RETURNING *;

-- name: list_assets
SELECT x.*, ac.name AS category_name, a.name AS area_name, u.full_name AS assigned_to_name,
       CASE WHEN x.under_warranty AND x.warranty_end_date IS NOT NULL
            THEN x.warranty_end_date - CURRENT_DATE END AS warranty_days_left,
       count(*) OVER () AS total_count
FROM assets x
JOIN asset_categories ac ON ac.id = x.category_id
JOIN areas a ON a.id = x.area_id
LEFT JOIN users u ON u.id = x.assigned_to
WHERE NOT x.is_deleted
  AND x.area_id = ANY(%(area_ids)s)
  AND (%(q)s::TEXT IS NULL OR x.asset_name ILIKE '%%' || %(q)s || '%%' OR x.asset_code ILIKE '%%' || %(q)s || '%%'
       OR x.serial_number ILIKE '%%' || %(q)s || '%%')
  AND (%(status)s::TEXT IS NULL OR x.status = %(status)s)
  AND (%(category_id)s::INT IS NULL OR x.category_id = %(category_id)s)
  AND (%(expiring_in_days)s::INT IS NULL OR
       (x.under_warranty AND x.warranty_end_date BETWEEN CURRENT_DATE AND CURRENT_DATE + %(expiring_in_days)s))
ORDER BY x.asset_name, x.id
LIMIT %(limit)s OFFSET %(offset)s;

-- name: get_asset
SELECT x.*, ac.name AS category_name, a.name AS area_name, u.full_name AS assigned_to_name,
       CASE WHEN x.under_warranty AND x.warranty_end_date IS NOT NULL
            THEN x.warranty_end_date - CURRENT_DATE END AS warranty_days_left
FROM assets x
JOIN asset_categories ac ON ac.id = x.category_id
JOIN areas a ON a.id = x.area_id
LEFT JOIN users u ON u.id = x.assigned_to
WHERE x.id = %(id)s AND NOT x.is_deleted AND x.area_id = ANY(%(area_ids)s);

-- name: insert_asset
INSERT INTO assets (asset_name, asset_code, category_id, area_id, purchase_date, purchase_cost, vendor,
                    serial_number, assigned_to, location, status, notes, under_warranty,
                    warranty_start_date, warranty_end_date, created_by)
VALUES (%(asset_name)s, upper(%(asset_code)s), %(category_id)s, %(area_id)s, %(purchase_date)s, %(purchase_cost)s,
        %(vendor)s, %(serial_number)s, %(assigned_to)s, %(location)s, %(status)s, %(notes)s, %(under_warranty)s,
        %(warranty_start_date)s, %(warranty_end_date)s, %(user_id)s)
RETURNING id;

-- name: update_asset
UPDATE assets SET asset_name = %(asset_name)s, asset_code = upper(%(asset_code)s), category_id = %(category_id)s,
       area_id = %(area_id)s, purchase_date = %(purchase_date)s, purchase_cost = %(purchase_cost)s,
       vendor = %(vendor)s, serial_number = %(serial_number)s, assigned_to = %(assigned_to)s,
       location = %(location)s, status = %(status)s, notes = %(notes)s, under_warranty = %(under_warranty)s,
       warranty_start_date = %(warranty_start_date)s, warranty_end_date = %(warranty_end_date)s
WHERE id = %(id)s AND NOT is_deleted RETURNING id;

-- name: soft_delete_asset
UPDATE assets SET is_deleted = TRUE WHERE id = %(id)s RETURNING id;

-- name: list_asset_repairs
SELECT * FROM asset_repairs WHERE asset_id = %(asset_id)s ORDER BY repair_date DESC, id DESC;

-- name: insert_asset_repair
INSERT INTO asset_repairs (asset_id, repair_date, issue, cost, repaired_by, covered_by_warranty, created_by)
VALUES (%(asset_id)s, %(repair_date)s, %(issue)s, %(cost)s, %(repaired_by)s, %(covered_by_warranty)s, %(user_id)s)
RETURNING *;

-- name: list_asset_attachments
SELECT id, kind, file_path, created_at FROM asset_attachments WHERE asset_id = %(asset_id)s ORDER BY id;

-- name: insert_asset_attachment
INSERT INTO asset_attachments (asset_id, kind, file_path, created_by)
VALUES (%(asset_id)s, %(kind)s, %(file_path)s, %(user_id)s) RETURNING id, kind, file_path, created_at;
