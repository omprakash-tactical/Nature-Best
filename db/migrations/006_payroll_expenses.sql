-- Expenses: every running cost of the business (rent, electricity, fuel, packing material, salaries, ...).
-- Payroll: one row per employee per month, built from users.monthly_salary. Paying a payroll row writes the matching
-- SALARY row into expenses, so the Expenses list is the single place that shows ALL money spent.

CREATE TABLE expenses (
    id            BIGSERIAL PRIMARY KEY,
    expense_date  DATE NOT NULL,
    category      VARCHAR(30) NOT NULL CHECK (category IN
                    ('SALARY','RENT','ELECTRICITY','FUEL','TRANSPORT','PACKING','MARKETING','REPAIR',
                     'INTERNET_PHONE','OFFICE','TEA_FOOD','LICENCE_TAX','OTHER')),
    amount        NUMERIC(14,2) NOT NULL CHECK (amount > 0),
    area_id       BIGINT REFERENCES areas(id),                         -- NULL = head office / not tied to one area
    payment_mode  VARCHAR(10) NOT NULL DEFAULT 'CASH' CHECK (payment_mode IN ('CASH','UPI','BANK')),
    paid_to       VARCHAR(150) NOT NULL DEFAULT '',
    notes         TEXT NOT NULL DEFAULT '',
    payroll_id    BIGINT UNIQUE,                                       -- set when the row was made by paying a salary
    created_by    BIGINT REFERENCES users(id),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by    BIGINT REFERENCES users(id),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_expenses_date ON expenses(expense_date);
CREATE INDEX ix_expenses_area_date ON expenses(area_id, expense_date);

CREATE TABLE payroll (
    id            BIGSERIAL PRIMARY KEY,
    user_id       BIGINT NOT NULL REFERENCES users(id),
    period        DATE NOT NULL CHECK (period = date_trunc('month', period)::DATE),   -- first day of the month
    base_salary   NUMERIC(12,2) NOT NULL CHECK (base_salary >= 0),
    bonus         NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (bonus >= 0),
    deduction     NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (deduction >= 0),   -- advance, leave cut, ...
    net_pay       NUMERIC(12,2) GENERATED ALWAYS AS (base_salary + bonus - deduction) STORED,
    status        VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','PAID')),
    paid_on       DATE,
    payment_mode  VARCHAR(10) CHECK (payment_mode IN ('CASH','UPI','BANK')),
    notes         TEXT NOT NULL DEFAULT '',
    created_by    BIGINT REFERENCES users(id),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, period),
    CHECK (base_salary + bonus - deduction >= 0),
    CHECK ((status = 'PAID') = (paid_on IS NOT NULL))
);
CREATE INDEX ix_payroll_period ON payroll(period);
ALTER TABLE expenses ADD CONSTRAINT fk_expenses_payroll FOREIGN KEY (payroll_id) REFERENCES payroll(id);

-- 'payroll' and 'expenses' become permission modules
ALTER TABLE role_permissions DROP CONSTRAINT role_permissions_module_check;
ALTER TABLE role_permissions ADD CONSTRAINT role_permissions_module_check
    CHECK (module IN ('users','areas','assets','masters','purchases','stock',
                      'sales','udhar','settlements','dashboard','audit','rates','payroll','expenses'));

-- Salaries are private: Admin only. Supervisors can record and see day-to-day expenses; Admin can change this later
-- from Roles & Permissions.
WITH matrix(role_code, module, actions) AS (VALUES
    ('ADMIN',      'payroll',  ARRAY['view','create','edit','delete']),
    ('ADMIN',      'expenses', ARRAY['view','create','edit','delete']),
    ('SUPERVISOR', 'expenses', ARRAY['view','create','edit'])
)
INSERT INTO role_permissions (role_id, module, action)
SELECT r.id, m.module, a.action
FROM matrix m
JOIN roles r ON r.code = m.role_code
CROSS JOIN LATERAL unnest(m.actions) AS a(action)
ON CONFLICT (role_id, module, action) DO NOTHING;
