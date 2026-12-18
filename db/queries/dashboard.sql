-- Dashboard & reports. Every query is limited to the caller's areas (%(area_ids)s) and a date range.
--
-- Profit rules:
--   revenue      = sales - sales returns
--   COGS         = cost of items sold (buying rate at time of sale) - cost of returned items
--   gross profit = revenue - COGS
--   stock loss   = value of DAMAGE / ADJUSTMENT / SETTLEMENT stock movements (signed)
--   settlement   = approved settlement adjustments (cash shortage/excess, write-offs, rounding...)
--   expenses     = everything in the expenses table (incl. paid salaries) except the part allocated to packing runs (that part is
--                  product cost and reaches the profit through COGS when sold); head-office rows only when %(include_hq)s
--   net profit   = gross profit + stock loss + settlement adjustments - expenses   (negative = loss)

-- name: summary
WITH
pur AS (SELECT COALESCE(SUM(grand_total), 0) AS v, count(*) AS n FROM purchases
        WHERE NOT is_deleted AND (area_id = ANY(%(area_ids)s) OR (%(include_hq)s AND area_id = (SELECT id FROM areas WHERE is_master)))
          AND purchase_date BETWEEN %(date_from)s AND %(date_to)s),
sal AS (SELECT COALESCE(SUM(grand_total), 0) AS v, COALESCE(SUM(cost_total), 0) AS cost,
               COALESCE(SUM(amount_paid), 0) AS paid, COALESCE(SUM(udhar_amount), 0) AS udhar, count(*) AS n
        FROM sales WHERE NOT is_deleted AND area_id = ANY(%(area_ids)s) AND sale_date BETWEEN %(date_from)s AND %(date_to)s),
ret AS (SELECT COALESCE(SUM(ri.amount), 0) AS v, COALESCE(SUM(ri.quantity * si.unit_cost), 0) AS cost
        FROM sale_returns r JOIN sale_return_items ri ON ri.sale_return_id = r.id
        JOIN sale_items si ON si.id = ri.sale_item_id
        WHERE r.area_id = ANY(%(area_ids)s) AND r.return_date BETWEEN %(date_from)s AND %(date_to)s),
col AS (SELECT COALESCE(SUM(amount), 0) AS v FROM payments
        WHERE area_id = ANY(%(area_ids)s) AND payment_date BETWEEN %(date_from)s AND %(date_to)s),
loss AS (SELECT COALESCE(SUM(quantity * unit_cost), 0) AS v FROM stock_movements
         WHERE area_id = ANY(%(area_ids)s) AND movement_date BETWEEN %(date_from)s AND %(date_to)s
           AND movement_type IN ('DAMAGE', 'ADJUSTMENT', 'SETTLEMENT')),
adj AS (SELECT COALESCE(SUM(a.amount), 0) AS v FROM settlement_adjustments a
        JOIN settlements st ON st.id = a.settlement_id
        WHERE st.status = 'APPROVED' AND st.area_id = ANY(%(area_ids)s)
          AND st.period BETWEEN date_trunc('month', %(date_from)s::DATE)::DATE AND %(date_to)s),
exp AS (SELECT COALESCE(SUM(running_amount), 0) AS v, COALESCE(SUM(running_amount) FILTER (WHERE category = 'SALARY'), 0) AS salary
        FROM v_expenses WHERE (area_id = ANY(%(area_ids)s) OR (area_id IS NULL AND %(include_hq)s))
          AND expense_date BETWEEN %(date_from)s AND %(date_to)s),
udh AS (SELECT COALESCE(SUM(balance), 0) AS v FROM v_customer_balance WHERE area_id = ANY(%(area_ids)s) AND balance > 0),
stk AS (SELECT COALESCE(SUM(quantity * buying_rate), 0) AS v,
               count(*) FILTER (WHERE s.quantity < p.reorder_level) AS low
        FROM stock s JOIN products p ON p.id = s.product_id
        WHERE s.area_id = ANY(%(area_ids)s) OR (%(include_hq)s AND s.area_id = (SELECT id FROM areas WHERE is_master)))
SELECT pur.v AS total_purchases, pur.n AS purchase_count,
       sal.v AS total_sales, sal.n AS sale_count, ret.v AS sales_returns,
       sal.v - ret.v AS net_revenue,
       sal.cost - ret.cost AS cost_of_goods_sold,
       (sal.v - ret.v) - (sal.cost - ret.cost) AS gross_profit,
       round(loss.v, 2) AS stock_loss, adj.v AS settlement_adjustments,
       round((sal.v - ret.v) - (sal.cost - ret.cost) + loss.v + adj.v - exp.v, 2) AS net_profit,
       sal.paid AS cash_sales, sal.udhar AS udhar_given, col.v AS udhar_collected,
       udh.v AS udhar_outstanding, round(stk.v, 2) AS stock_value, stk.low AS low_stock_items,
       exp.v AS expenses, exp.salary AS salary_expense,
       round((sal.v - ret.v) - (sal.cost - ret.cost) + loss.v + adj.v, 2) AS profit_before_expenses
FROM pur, sal, ret, col, loss, adj, exp, udh, stk;

-- name: sales_trend
-- Daily sales and gross profit (for the line chart)
SELECT d::DATE AS day,
       COALESCE(SUM(s.grand_total), 0) AS sales,
       COALESCE(SUM(s.grand_total - s.cost_total), 0) AS gross_profit,
       count(s.id) AS bills
FROM generate_series(%(date_from)s::DATE, %(date_to)s::DATE, INTERVAL '1 day') d
LEFT JOIN sales s ON s.sale_date = d::DATE AND NOT s.is_deleted AND s.area_id = ANY(%(area_ids)s)
GROUP BY d ORDER BY d;

-- name: area_wise
-- One row per area: purchases, sales, profit, udhar given/collected/outstanding
SELECT a.id AS area_id, a.name AS area, a.code,
       COALESCE((SELECT round(SUM(m.quantity * m.unit_cost), 2) FROM stock_movements m
                 WHERE m.area_id = a.id AND m.movement_type = 'TRANSFER_IN'
                   AND m.movement_date BETWEEN %(date_from)s AND %(date_to)s), 0) AS purchases,   -- stock received from master
       COALESCE(s.sales, 0) AS sales,
       COALESCE(s.sales - s.cost, 0) AS gross_profit,
       COALESCE(s.bills, 0) AS bills,
       COALESCE(s.udhar, 0) AS udhar_given,
       COALESCE((SELECT SUM(amount) FROM payments p WHERE p.area_id = a.id
                 AND p.payment_date BETWEEN %(date_from)s AND %(date_to)s), 0) AS udhar_collected,
       COALESCE((SELECT SUM(balance) FROM v_customer_balance b WHERE b.area_id = a.id AND b.balance > 0), 0)
           AS udhar_outstanding,
       COALESCE((SELECT round(SUM(quantity * buying_rate), 2) FROM stock st WHERE st.area_id = a.id), 0)
           AS stock_value
FROM areas a
LEFT JOIN (SELECT area_id, SUM(grand_total) AS sales, SUM(cost_total) AS cost, SUM(udhar_amount) AS udhar,
                  count(*) AS bills
           FROM sales WHERE NOT is_deleted AND sale_date BETWEEN %(date_from)s AND %(date_to)s
           GROUP BY area_id) s ON s.area_id = a.id
WHERE a.id = ANY(%(area_ids)s)
ORDER BY sales DESC NULLS LAST, a.name;

-- name: top_products
SELECT p.id AS product_id, p.name AS product, u.symbol AS unit,
       SUM(i.quantity) AS quantity, SUM(i.line_total) AS sales,
       SUM(i.line_total - i.quantity * i.unit_cost) AS gross_profit
FROM sale_items i
JOIN sales s ON s.id = i.sale_id
JOIN products p ON p.id = i.product_id
JOIN units u ON u.id = p.unit_id
WHERE NOT s.is_deleted AND s.area_id = ANY(%(area_ids)s) AND s.sale_date BETWEEN %(date_from)s AND %(date_to)s
GROUP BY p.id, p.name, u.symbol
ORDER BY sales DESC
LIMIT %(limit)s;

-- name: purchase_vs_sales_monthly
SELECT to_char(m, 'YYYY-MM') AS month,
       COALESCE((SELECT SUM(grand_total) FROM purchases p WHERE NOT p.is_deleted
                 AND (p.area_id = ANY(%(area_ids)s) OR (%(include_hq)s AND p.area_id = (SELECT id FROM areas WHERE is_master)))
                 AND date_trunc('month', p.purchase_date) = m), 0) AS purchases,
       COALESCE((SELECT SUM(grand_total) FROM sales s WHERE NOT s.is_deleted AND s.area_id = ANY(%(area_ids)s)
                 AND date_trunc('month', s.sale_date) = m), 0) AS sales
FROM generate_series(date_trunc('month', %(date_from)s::DATE), date_trunc('month', %(date_to)s::DATE),
                     INTERVAL '1 month') m
ORDER BY m;

-- name: salesperson_wise
SELECT u.id AS user_id, u.full_name AS salesperson, r.name AS role, count(s.id) AS bills,
       COALESCE(SUM(s.grand_total), 0) AS sales, COALESCE(SUM(s.udhar_amount), 0) AS udhar_given
FROM sales s JOIN users u ON u.id = s.salesperson_id JOIN roles r ON r.id = u.role_id
WHERE NOT s.is_deleted AND s.area_id = ANY(%(area_ids)s) AND s.sale_date BETWEEN %(date_from)s AND %(date_to)s
GROUP BY u.id, u.full_name, r.name
ORDER BY sales DESC;

-- name: expenses_by_category
-- Expense lines of the profit & loss statement (same scope and dates as the summary).
SELECT category, COALESCE(SUM(running_amount), 0) AS total
FROM v_expenses
WHERE (area_id = ANY(%(area_ids)s) OR (area_id IS NULL AND %(include_hq)s))
  AND expense_date BETWEEN %(date_from)s AND %(date_to)s
GROUP BY category ORDER BY total DESC;

-- name: channel_wise
-- Sales, gross profit and bills per selling channel (door to door / wholesale / online).
SELECT c.code AS channel, c.name, COALESCE(SUM(s.grand_total), 0) AS sales,
       COALESCE(SUM(s.grand_total - s.cost_total), 0) AS gross_profit, count(s.id) AS bills,
       COALESCE(SUM(s.udhar_amount), 0) AS udhar_given
FROM sales_channels c
LEFT JOIN sales s ON s.channel = c.code AND NOT s.is_deleted AND s.area_id = ANY(%(area_ids)s)
                 AND s.sale_date BETWEEN %(date_from)s AND %(date_to)s
GROUP BY c.code, c.name, c.sort_order
ORDER BY c.sort_order;
