-- System / health checks.

-- name: ping
SELECT 1 AS ok;

-- name: last_migration
SELECT filename, applied_at FROM schema_migrations ORDER BY filename DESC LIMIT 1;
