-- Users, roles, areas, auth.
-- Format: "-- name: <query_name>" starts a query. Parameters use %(name)s (always bound, never formatted).

-- name: get_user_for_login
SELECT u.id, u.username, u.password_hash, u.full_name, u.is_active, u.token_version, r.code AS role_code
FROM users u JOIN roles r ON r.id = u.role_id
WHERE u.username = %(username)s;

-- name: get_auth_user
SELECT u.id, u.username, u.full_name, u.email, u.phone, u.is_active, u.token_version,
       r.id AS role_id, r.code AS role_code, r.name AS role_name, r.sees_all_areas,
       COALESCE((SELECT array_agg(p.module || '.' || p.action) FROM role_permissions p WHERE p.role_id = r.id),
                '{}') AS permissions,
       COALESCE((SELECT array_agg(a) FROM fn_user_area_ids(u.id) a), '{}') AS area_ids
FROM users u JOIN roles r ON r.id = u.role_id
WHERE u.id = %(id)s;

-- name: count_recent_failed_logins
SELECT count(*) AS n FROM login_attempts
WHERE username = %(username)s AND NOT success
  AND attempted_at > now() - make_interval(mins => %(minutes)s)
  AND attempted_at > COALESCE((SELECT max(attempted_at) FROM login_attempts
                               WHERE username = %(username)s AND success), '-infinity');

-- name: record_login_attempt
INSERT INTO login_attempts (username, ip_address, success) VALUES (%(username)s, %(ip)s, %(success)s);

-- name: touch_last_login
UPDATE users SET last_login = now() WHERE id = %(id)s;

-- name: insert_refresh_token
INSERT INTO refresh_tokens (jti, user_id, expires_at) VALUES (%(jti)s, %(user_id)s, %(expires_at)s);

-- name: revoke_refresh_token
-- Returns the row only if it was still valid → used for rotation (each refresh token works once).
UPDATE refresh_tokens SET revoked_at = now()
WHERE jti = %(jti)s AND user_id = %(user_id)s AND revoked_at IS NULL AND expires_at > now()
RETURNING jti;

-- name: revoke_all_user_tokens
UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = %(user_id)s AND revoked_at IS NULL;

-- name: bump_token_version
UPDATE users SET token_version = token_version + 1 WHERE id = %(id)s;

-- name: get_password_hash
SELECT password_hash FROM users WHERE id = %(id)s;

-- name: set_password
UPDATE users SET password_hash = %(password_hash)s, token_version = token_version + 1 WHERE id = %(id)s;

-- ---------- Areas ----------

-- name: list_areas
SELECT a.*, count(*) OVER () AS total_count
FROM areas a
WHERE NOT a.is_master AND (%(all)s OR a.id = ANY(%(area_ids)s))
  AND (%(q)s::TEXT IS NULL OR a.name ILIKE '%%' || %(q)s || '%%' OR a.code ILIKE '%%' || %(q)s || '%%')
  AND (%(is_active)s::BOOLEAN IS NULL OR a.is_active = %(is_active)s)
ORDER BY a.name
LIMIT %(limit)s OFFSET %(offset)s;

-- name: get_area
SELECT * FROM areas WHERE id = %(id)s;

-- name: insert_area
INSERT INTO areas (name, code, description) VALUES (%(name)s, upper(%(code)s), %(description)s)
RETURNING *;

-- name: update_area
UPDATE areas SET name = %(name)s, code = upper(%(code)s), description = %(description)s, is_active = %(is_active)s
WHERE id = %(id)s RETURNING *;

-- name: deactivate_area
UPDATE areas SET is_active = FALSE WHERE id = %(id)s RETURNING *;

-- ---------- Roles & permissions ----------

-- name: list_roles
SELECT r.*,
       COALESCE((SELECT array_agg(p.module || '.' || p.action ORDER BY p.module, p.action)
                 FROM role_permissions p WHERE p.role_id = r.id), '{}') AS permissions
FROM roles r ORDER BY r.id;

-- name: add_role_permission
INSERT INTO role_permissions (role_id, module, action) VALUES (%(role_id)s, %(module)s, %(action)s)
ON CONFLICT DO NOTHING RETURNING *;

-- name: remove_role_permission
DELETE FROM role_permissions WHERE role_id = %(role_id)s AND module = %(module)s AND action = %(action)s
RETURNING *;

-- ---------- Users ----------

-- name: list_users
SELECT u.id, u.username, u.full_name, u.email, u.phone, u.is_active, u.last_login, u.created_at, u.monthly_salary,
       r.id AS role_id, r.code AS role_code, r.name AS role_name,
       COALESCE((SELECT array_agg(ua.area_id ORDER BY ua.area_id) FROM user_areas ua WHERE ua.user_id = u.id), '{}')
           AS assigned_areas,
       count(*) OVER () AS total_count
FROM users u JOIN roles r ON r.id = u.role_id
WHERE (%(q)s::TEXT IS NULL OR u.full_name ILIKE '%%' || %(q)s || '%%' OR u.username ILIKE '%%' || %(q)s || '%%'
       OR u.phone ILIKE '%%' || %(q)s || '%%')
  AND (%(role_id)s::INT IS NULL OR u.role_id = %(role_id)s)
  AND (%(area_id)s::BIGINT IS NULL OR EXISTS (SELECT 1 FROM user_areas x WHERE x.user_id = u.id AND x.area_id = %(area_id)s))
  AND (%(is_active)s::BOOLEAN IS NULL OR u.is_active = %(is_active)s)
ORDER BY u.full_name, u.id
LIMIT %(limit)s OFFSET %(offset)s;

-- name: get_user
SELECT u.id, u.username, u.full_name, u.email, u.phone, u.is_active, u.last_login, u.created_at, u.monthly_salary,
       r.id AS role_id, r.code AS role_code, r.name AS role_name,
       COALESCE((SELECT array_agg(ua.area_id ORDER BY ua.area_id) FROM user_areas ua WHERE ua.user_id = u.id), '{}')
           AS assigned_areas
FROM users u JOIN roles r ON r.id = u.role_id
WHERE u.id = %(id)s;

-- name: insert_user
INSERT INTO users (username, password_hash, full_name, email, phone, role_id, monthly_salary, created_by)
VALUES (%(username)s, %(password_hash)s, %(full_name)s, %(email)s, %(phone)s, %(role_id)s, %(monthly_salary)s, %(created_by)s)
RETURNING id;

-- name: update_user
UPDATE users SET full_name = %(full_name)s, email = %(email)s, phone = %(phone)s,
                 role_id = %(role_id)s, is_active = %(is_active)s, monthly_salary = %(monthly_salary)s,
                 token_version = token_version + CASE WHEN is_active AND NOT %(is_active)s THEN 1 ELSE 0 END
WHERE id = %(id)s RETURNING id;

-- name: clear_user_areas
DELETE FROM user_areas WHERE user_id = %(user_id)s;

-- name: add_user_areas
INSERT INTO user_areas (user_id, area_id)
SELECT %(user_id)s, unnest(%(area_ids)s::BIGINT[]) ON CONFLICT DO NOTHING;

-- name: deactivate_user
UPDATE users SET is_active = FALSE, token_version = token_version + 1 WHERE id = %(id)s RETURNING id;

-- name: role_exists
SELECT id, code FROM roles WHERE id = %(id)s;

-- name: count_active_areas_in
SELECT count(*) AS n FROM areas WHERE id = ANY(%(ids)s) AND is_active AND NOT is_master;
