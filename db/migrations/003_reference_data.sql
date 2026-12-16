-- Roles and the default permission matrix (Admin can change it later from the Users > Permissions screen).

INSERT INTO roles (code, name, sees_all_areas) VALUES
    ('ADMIN',      'Admin',      TRUE),
    ('EXECUTIVE',  'Executive',  FALSE),
    ('SUPERVISOR', 'Supervisor', FALSE),
    ('EMPLOYEE',   'Employee',   FALSE),
    ('DRIVER',     'Driver',     FALSE),
    ('LOADER',     'Loader',     FALSE);

WITH matrix(role_code, module, actions) AS (VALUES
    -- Admin: everything
    ('ADMIN', 'users',       ARRAY['view','create','edit','delete']),
    ('ADMIN', 'areas',       ARRAY['view','create','edit','delete']),
    ('ADMIN', 'assets',      ARRAY['view','create','edit','delete']),
    ('ADMIN', 'masters',     ARRAY['view','create','edit','delete']),
    ('ADMIN', 'purchases',   ARRAY['view','create','edit','delete']),
    ('ADMIN', 'stock',       ARRAY['view','create','edit','delete']),
    ('ADMIN', 'sales',       ARRAY['view','create','edit','delete']),
    ('ADMIN', 'udhar',       ARRAY['view','create','edit','delete','collect']),
    ('ADMIN', 'settlements', ARRAY['view','create','edit','delete','approve']),
    ('ADMIN', 'dashboard',   ARRAY['view']),
    ('ADMIN', 'audit',       ARRAY['view']),
    -- Executive
    ('EXECUTIVE', 'users',       ARRAY['view']),
    ('EXECUTIVE', 'areas',       ARRAY['view']),
    ('EXECUTIVE', 'assets',      ARRAY['view','create','edit','delete']),
    ('EXECUTIVE', 'masters',     ARRAY['view','create','edit','delete']),
    ('EXECUTIVE', 'purchases',   ARRAY['view','create','edit','delete']),
    ('EXECUTIVE', 'stock',       ARRAY['view','create','edit','delete']),
    ('EXECUTIVE', 'sales',       ARRAY['view','create','edit','delete']),
    ('EXECUTIVE', 'udhar',       ARRAY['view','create','edit','delete','collect']),
    ('EXECUTIVE', 'settlements', ARRAY['view','create','edit','approve']),
    ('EXECUTIVE', 'dashboard',   ARRAY['view']),
    -- Supervisor
    ('SUPERVISOR', 'areas',       ARRAY['view']),
    ('SUPERVISOR', 'assets',      ARRAY['view']),
    ('SUPERVISOR', 'masters',     ARRAY['view','create','edit']),
    ('SUPERVISOR', 'purchases',   ARRAY['view','create']),
    ('SUPERVISOR', 'stock',       ARRAY['view','edit']),
    ('SUPERVISOR', 'sales',       ARRAY['view','create','edit','delete']),
    ('SUPERVISOR', 'udhar',       ARRAY['view','create','edit','delete','collect']),
    ('SUPERVISOR', 'settlements', ARRAY['view','create','edit']),
    ('SUPERVISOR', 'dashboard',   ARRAY['view']),
    -- Employee
    ('EMPLOYEE', 'areas',     ARRAY['view']),
    ('EMPLOYEE', 'masters',   ARRAY['view']),
    ('EMPLOYEE', 'stock',     ARRAY['view']),
    ('EMPLOYEE', 'sales',     ARRAY['view','create']),
    ('EMPLOYEE', 'udhar',     ARRAY['view','create']),
    ('EMPLOYEE', 'dashboard', ARRAY['view']),
    -- Driver
    ('DRIVER', 'areas',   ARRAY['view']),
    ('DRIVER', 'masters', ARRAY['view']),
    ('DRIVER', 'stock',   ARRAY['view']),
    ('DRIVER', 'sales',   ARRAY['view','create']),
    ('DRIVER', 'udhar',   ARRAY['view','collect']),
    -- Loader
    ('LOADER', 'areas', ARRAY['view']),
    ('LOADER', 'stock', ARRAY['view'])
)
INSERT INTO role_permissions (role_id, module, action)
SELECT r.id, m.module, a.action
FROM matrix m
JOIN roles r ON r.code = m.role_code
CROSS JOIN LATERAL unnest(m.actions) AS a(action);

INSERT INTO units (name, symbol) VALUES
    ('Piece', 'pcs'), ('Kilogram', 'kg'), ('Gram', 'g'), ('Litre', 'ltr'), ('Box', 'box'),
    ('Packet', 'pkt'), ('Dozen', 'dzn'), ('Bag', 'bag');

INSERT INTO asset_categories (name) VALUES
    ('Vehicle'), ('Machine'), ('Computer'), ('Furniture'), ('Electrical'), ('Other');
