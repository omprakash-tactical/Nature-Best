-- Monthly salary per staff member (shown only to users who can edit users, i.e. the admin).
ALTER TABLE users ADD COLUMN monthly_salary NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (monthly_salary >= 0);
