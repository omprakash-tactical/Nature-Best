-- Distributors, customers, products, categories, units.

-- name: list_distributors
SELECT d.*, a.name AS area_name, count(*) OVER () AS total_count
FROM distributors d LEFT JOIN areas a ON a.id = d.area_id
WHERE (%(q)s::TEXT IS NULL OR d.name ILIKE '%%' || %(q)s || '%%' OR d.phone ILIKE '%%' || %(q)s || '%%'
       OR d.gstin ILIKE '%%' || %(q)s || '%%')
  AND (%(is_active)s::BOOLEAN IS NULL OR d.is_active = %(is_active)s)
ORDER BY d.name
LIMIT %(limit)s OFFSET %(offset)s;

-- name: get_distributor
SELECT * FROM distributors WHERE id = %(id)s;

-- name: insert_distributor
INSERT INTO distributors (name, contact_person, phone, email, address, gstin, area_id, created_by)
VALUES (%(name)s, %(contact_person)s, %(phone)s, %(email)s, %(address)s, upper(%(gstin)s), %(area_id)s, %(user_id)s)
RETURNING *;

-- name: update_distributor
UPDATE distributors SET name = %(name)s, contact_person = %(contact_person)s, phone = %(phone)s, email = %(email)s,
       address = %(address)s, gstin = upper(%(gstin)s), area_id = %(area_id)s, is_active = %(is_active)s
WHERE id = %(id)s RETURNING *;

-- ---------- Customers (area scoped) ----------

-- name: list_customers
SELECT c.*, a.name AS area_name, b.balance, count(*) OVER () AS total_count
FROM customers c
JOIN areas a ON a.id = c.area_id
JOIN v_customer_balance b ON b.customer_id = c.id
WHERE c.area_id = ANY(%(area_ids)s)
  AND (%(q)s::TEXT IS NULL OR c.name ILIKE '%%' || %(q)s || '%%' OR c.phone ILIKE '%%' || %(q)s || '%%')
  AND (%(is_active)s::BOOLEAN IS NULL OR c.is_active = %(is_active)s)
  AND (NOT %(with_udhar)s OR b.balance > 0)
ORDER BY c.name
LIMIT %(limit)s OFFSET %(offset)s;

-- name: get_customer
SELECT c.*, a.name AS area_name, fn_customer_balance(c.id) AS balance
FROM customers c JOIN areas a ON a.id = c.area_id
WHERE c.id = %(id)s AND c.area_id = ANY(%(area_ids)s);

-- name: insert_customer
INSERT INTO customers (name, phone, address, area_id, credit_limit, opening_balance, created_by)
VALUES (%(name)s, %(phone)s, %(address)s, %(area_id)s, %(credit_limit)s, %(opening_balance)s, %(user_id)s)
RETURNING *;

-- name: insert_opening_balance
INSERT INTO customer_ledger (customer_id, area_id, entry_date, entry_type, debit, narration, created_by)
VALUES (%(customer_id)s, %(area_id)s, CURRENT_DATE, 'OPENING', %(amount)s, 'Opening balance', %(user_id)s);

-- name: update_customer
-- Opening balance is not editable after creation (it is already in the ledger).
UPDATE customers SET name = %(name)s, phone = %(phone)s, address = %(address)s, area_id = %(area_id)s,
       credit_limit = %(credit_limit)s, is_active = %(is_active)s
WHERE id = %(id)s RETURNING *;

-- name: customer_ledger
SELECT l.entry_date, l.entry_type, l.narration, l.debit, l.credit, l.ref_type, l.ref_id,
       SUM(l.debit - l.credit) OVER (ORDER BY l.entry_date, l.id) AS balance
FROM customer_ledger l
WHERE l.customer_id = %(customer_id)s
ORDER BY l.entry_date, l.id;

-- ---------- Categories / units ----------

-- name: list_categories
SELECT * FROM categories ORDER BY name;

-- name: insert_category
INSERT INTO categories (name) VALUES (%(name)s) RETURNING *;

-- name: list_units
SELECT * FROM units ORDER BY name;

-- name: insert_unit
INSERT INTO units (name, symbol) VALUES (%(name)s, %(symbol)s) RETURNING *;

-- ---------- Products ----------

-- name: list_products
SELECT p.*, u.symbol AS unit_symbol, c.name AS category_name, par.name AS parent_name,
       count(*) OVER () AS total_count
FROM products p
LEFT JOIN products par ON par.id = p.parent_product_id
JOIN units u ON u.id = p.unit_id
LEFT JOIN categories c ON c.id = p.category_id
WHERE (%(q)s::TEXT IS NULL OR p.name ILIKE '%%' || %(q)s || '%%' OR p.sku ILIKE '%%' || %(q)s || '%%')
  AND (%(category_id)s::INT IS NULL OR p.category_id = %(category_id)s)
  AND (%(is_active)s::BOOLEAN IS NULL OR p.is_active = %(is_active)s)
  AND (%(kind)s::TEXT IS NULL OR (%(kind)s = 'PACK' AND p.parent_product_id IS NOT NULL)
       OR (%(kind)s = 'BULK' AND p.parent_product_id IS NULL))
ORDER BY p.name
LIMIT %(limit)s OFFSET %(offset)s;

-- name: get_product
SELECT p.*, u.symbol AS unit_symbol FROM products p JOIN units u ON u.id = p.unit_id WHERE p.id = %(id)s;

-- name: insert_product
INSERT INTO products (name, sku, category_id, unit_id, hsn_code, reorder_level, parent_product_id, pack_weight, created_by)
VALUES (%(name)s, upper(%(sku)s), %(category_id)s, %(unit_id)s, %(hsn_code)s, %(reorder_level)s,
        %(parent_product_id)s, %(pack_weight)s, %(user_id)s)
RETURNING *;

-- name: update_product
UPDATE products SET name = %(name)s, sku = upper(%(sku)s), category_id = %(category_id)s, unit_id = %(unit_id)s,
       hsn_code = %(hsn_code)s, reorder_level = %(reorder_level)s, is_active = %(is_active)s,
       parent_product_id = %(parent_product_id)s, pack_weight = %(pack_weight)s
WHERE id = %(id)s RETURNING *;

-- name: customer_by_phone
SELECT id, name, is_active FROM customers WHERE area_id = %(area_id)s AND phone = %(phone)s ORDER BY is_active DESC, id LIMIT 1;
