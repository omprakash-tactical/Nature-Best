-- Expenses. Area scope: a row is visible when its area is one of the caller's areas, or (head-office rows, area NULL)
-- when %(include_hq)s is true (no single-area filter).

-- name: list_expenses
SELECT e.*, a.name AS area_name, a.code AS area_code, u.full_name AS created_by_name,
       count(*) OVER () AS total_count
FROM v_expenses e
LEFT JOIN areas a ON a.id = e.area_id
LEFT JOIN users u ON u.id = e.created_by
WHERE (e.area_id = ANY(%(area_ids)s) OR (e.area_id IS NULL AND %(include_hq)s))
  AND (%(date_from)s::DATE IS NULL OR e.expense_date >= %(date_from)s)
  AND (%(date_to)s::DATE IS NULL OR e.expense_date <= %(date_to)s)
  AND (%(category)s::TEXT IS NULL OR e.category = %(category)s)
  AND (%(q)s::TEXT IS NULL OR e.paid_to ILIKE '%%' || %(q)s || '%%' OR e.notes ILIKE '%%' || %(q)s || '%%')
ORDER BY e.expense_date DESC, e.id DESC
LIMIT %(limit)s OFFSET %(offset)s;

-- name: expense_totals
SELECT e.category, COALESCE(SUM(e.amount), 0) AS total, COALESCE(SUM(e.allocated_amount), 0) AS allocated,
       COALESCE(SUM(e.running_amount), 0) AS running, count(*) AS n
FROM v_expenses e
WHERE (e.area_id = ANY(%(area_ids)s) OR (e.area_id IS NULL AND %(include_hq)s))
  AND (%(date_from)s::DATE IS NULL OR e.expense_date >= %(date_from)s)
  AND (%(date_to)s::DATE IS NULL OR e.expense_date <= %(date_to)s)
GROUP BY e.category
ORDER BY total DESC;

-- name: get_expense
SELECT e.*, a.name AS area_name, a.code AS area_code
FROM v_expenses e LEFT JOIN areas a ON a.id = e.area_id
WHERE e.id = %(id)s;

-- name: insert_expense
INSERT INTO expenses (expense_date, category, amount, area_id, payment_mode, paid_to, notes, payroll_id, created_by)
VALUES (%(expense_date)s, %(category)s, %(amount)s, %(area_id)s, %(payment_mode)s, %(paid_to)s, %(notes)s,
        %(payroll_id)s, %(user_id)s)
RETURNING id;

-- name: update_expense
UPDATE expenses SET expense_date = %(expense_date)s, category = %(category)s, amount = %(amount)s,
       area_id = %(area_id)s, payment_mode = %(payment_mode)s, paid_to = %(paid_to)s, notes = %(notes)s,
       updated_by = %(user_id)s, updated_at = now()
WHERE id = %(id)s RETURNING id;

-- name: delete_expense
DELETE FROM expenses WHERE id = %(id)s RETURNING id, category, amount;
