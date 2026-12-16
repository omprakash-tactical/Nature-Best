-- Append-only audit trail.

-- name: insert_audit
INSERT INTO audit_log (user_id, action, entity, entity_id, area_id, changes, ip_address)
VALUES (%(user_id)s, %(action)s, %(entity)s, %(entity_id)s, %(area_id)s, %(changes)s, %(ip)s);

-- name: list_audit
SELECT l.*, u.full_name AS user_name, a.name AS area_name, count(*) OVER () AS total_count
FROM audit_log l LEFT JOIN users u ON u.id = l.user_id LEFT JOIN areas a ON a.id = l.area_id
WHERE (%(entity)s::TEXT IS NULL OR l.entity = %(entity)s)
  AND (%(entity_id)s::TEXT IS NULL OR l.entity_id = %(entity_id)s)
  AND (%(user_id)s::BIGINT IS NULL OR l.user_id = %(user_id)s)
  AND (%(action)s::TEXT IS NULL OR l.action = %(action)s)
  AND (%(date_from)s::DATE IS NULL OR l.created_at >= %(date_from)s::DATE)
  AND (%(date_to)s::DATE IS NULL OR l.created_at < %(date_to)s::DATE + 1)
ORDER BY l.created_at DESC, l.id DESC
LIMIT %(limit)s OFFSET %(offset)s;
