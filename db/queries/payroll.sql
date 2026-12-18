-- Payroll: one row per employee per month. net_pay = base_salary + bonus - deduction (stored, generated).

-- name: list_payroll
SELECT p.*, u.full_name, u.username, r.name AS role_name,
       COALESCE((SELECT string_agg(a.code, ', ' ORDER BY a.code) FROM user_areas ua JOIN areas a ON a.id = ua.area_id
                 WHERE ua.user_id = u.id), '') AS area_codes,
       count(*) OVER () AS total_count
FROM payroll p
JOIN users u ON u.id = p.user_id
JOIN roles r ON r.id = u.role_id
WHERE (%(period)s::DATE IS NULL OR p.period = %(period)s)
  AND (%(status)s::TEXT IS NULL OR p.status = %(status)s)
  AND (%(user_id)s::BIGINT IS NULL OR p.user_id = %(user_id)s)
  AND (%(q)s::TEXT IS NULL OR u.full_name ILIKE '%%' || %(q)s || '%%' OR u.username ILIKE '%%' || %(q)s || '%%')
ORDER BY p.period DESC, r.name, u.full_name, p.id
LIMIT %(limit)s OFFSET %(offset)s;

-- name: payroll_totals
SELECT count(*) AS employees,
       COALESCE(SUM(base_salary), 0) AS base_salary, COALESCE(SUM(bonus), 0) AS bonus,
       COALESCE(SUM(deduction), 0) AS deduction, COALESCE(SUM(net_pay), 0) AS net_pay,
       COALESCE(SUM(net_pay) FILTER (WHERE status = 'PAID'), 0) AS paid,
       COALESCE(SUM(net_pay) FILTER (WHERE status = 'PENDING'), 0) AS pending
FROM payroll WHERE %(period)s::DATE IS NULL OR period = %(period)s;

-- name: get_payroll
SELECT p.*, u.full_name, u.username FROM payroll p JOIN users u ON u.id = p.user_id WHERE p.id = %(id)s;

-- name: generate_payroll
-- Adds a PENDING row for every active employee with a salary who doesn't have one for this month yet.
INSERT INTO payroll (user_id, period, base_salary, created_by)
SELECT u.id, %(period)s, u.monthly_salary, %(user_id)s
FROM users u
WHERE u.is_active AND u.monthly_salary > 0
ON CONFLICT (user_id, period) DO NOTHING
RETURNING id;

-- name: update_payroll
UPDATE payroll SET bonus = %(bonus)s, deduction = %(deduction)s, notes = %(notes)s, updated_at = now()
WHERE id = %(id)s AND status = 'PENDING' RETURNING id;

-- name: mark_paid
UPDATE payroll SET status = 'PAID', paid_on = %(paid_on)s, payment_mode = %(payment_mode)s, updated_at = now()
WHERE id = %(id)s AND status = 'PENDING' RETURNING id, user_id, period, net_pay;

-- name: delete_payroll
DELETE FROM payroll WHERE id = %(id)s AND status = 'PENDING' RETURNING id, user_id, period;

-- name: pending_ids
SELECT id FROM payroll WHERE period = %(period)s AND status = 'PENDING' ORDER BY id;
