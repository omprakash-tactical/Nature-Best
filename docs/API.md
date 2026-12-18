# API reference (`/api/v1/`)

All endpoints except login/refresh need `Authorization: Bearer <access token>`.
Errors come back as `{"detail": "..."}` or `{"field": ["..."]}` with HTTP 400/401/403/404.
Money and quantities are strings (`"1250.50"`). Dates are `YYYY-MM-DD`.

## Auth
| Method | Path | Body / notes |
|---|---|---|
| POST | `auth/login` | `{username, password}` → `{access, refresh, user}` |
| POST | `auth/refresh` | `{refresh}` → new pair (old refresh token stops working) |
| POST | `auth/logout` | `{refresh, all_devices?}` |
| GET | `auth/me` | current user, role, permissions, areas |
| POST | `auth/change-password` | `{old_password, new_password}` |

## Users, roles, areas
| Method | Path | Notes |
|---|---|---|
| GET/POST | `users` | filters: `search, role, area, is_active`. POST `{username, password, full_name, email, phone, role_id, assigned_areas:[ids]}` |
| GET/PUT/DELETE | `users/<id>` | PUT same body (password optional = reset). DELETE deactivates |
| GET | `roles` | roles with their permissions |
| POST/DELETE | `roles/permissions` | `{role_id, module, action}` grant / revoke |
| GET/POST | `areas` | `{name, code, description}` |
| GET/PUT/DELETE | `areas/<id>` | DELETE deactivates |

## Masters
| Method | Path | Notes |
|---|---|---|
| GET/POST | `distributors`, `distributors/<id>` (PUT, DELETE) | `{name, supplier_type: DISTRIBUTOR|MANUFACTURER|SUPPLIER, contact_person, phone, email, address, gstin, area_id}`; filter `type`. DELETE only if never bought from |
| GET | `suppliers/payables` | what we still owe each supplier (bills not fully paid) |
| GET/POST | `customers` | filters `search, area, with_udhar, type=RETAIL|WHOLESALE`. `{name, customer_type, gstin, phone, address, area_id, credit_limit, opening_balance}` |
| GET/PUT/DELETE | `customers/<id>` | includes current udhar `balance`. DELETE only without bills / payments / opening udhar |
| GET | `customers/<id>/ledger` | udhar ledger with running balance |
| GET/POST | `categories`, `units` | |
| GET/POST | `products`, `products/<id>` (PUT, DELETE) | `{name, sku, category_id, unit_id, hsn_code, reorder_level}`. DELETE only for a product with no history; `DELETE categories?id=` for an unused category |

## Rates (profit margin per product)
Needs the `rates` permission (Admin and Executive manage it, Supervisor can view). One rate card per product; all amounts are per one unit (kg, bag, ...).
| Method | Path | Notes |
|---|---|---|
| GET/POST | `rates` | filters `search, category, loss_only`. POST `{product_id, buy_rate, sell_rate, wastage_percent (default 1), packing_charge, delivery_charge, notes}`; a second card for the same product is a 400 |
| GET/PUT/DELETE | `rates/<id>` | PUT takes the same body (the product can't change) |

Every response also carries the calculated fields, computed in `db/queries/rates.sql` and never stored:
`wastage_amount = buy_rate × wastage_percent / 100`, `total_cost = buy_rate + wastage_amount + packing_charge + delivery_charge`,
`profit = sell_rate − total_cost`, `margin_percent = profit / sell_rate × 100`, `markup_percent = profit / total_cost × 100`.

## Assets
| Method | Path | Notes |
|---|---|---|
| GET/POST | `assets` | filters `status, category, expiring_in_days`. Response adds `warranty_status`, `warranty_days_left`, `repair_claimable_under_warranty` |
| GET/PUT/DELETE | `assets/<id>` | detail includes `repairs`, `attachments` |
| GET | `assets/warranty-expiring?days=30` | alert list |
| POST | `assets/<id>/repairs` | `{repair_date, issue, cost, repaired_by, covered_by_warranty}` |
| POST | `assets/<id>/attachments` | multipart `kind=BILL|WARRANTY|PHOTO`, `file` |
| GET | `assets/<id>/attachments/<att_id>` | download |
| GET/POST | `asset-categories` | |

## Purchases & stock
| Method | Path | Notes |
|---|---|---|
| GET/POST | `purchases` | POST `{purchase_date, area_id, distributor_id, bill_number, amount_paid, notes, add_to_stock, items:[{product_id, quantity, buying_rate, discount, tax_percent, description, batch_number, expiry_date}]}` |
| GET/PUT/DELETE | `purchases/<id>` | PUT (same body as POST) and DELETE only while the purchase is not in stock and, for DELETE, has no supplier payment. Detail includes `payments` and `balance_due` |
| POST | `purchases/<id>/payments` | pay the supplier (instalments): `{amount, mode: CASH|UPI|BANK, payment_date, remarks}`; `amount_paid` / `payment_status` follow the payment rows. POST `purchases` also takes `payment_mode` for the amount paid with the bill. Filters on the list: `payment_status`, `supplier_type` |
| POST | `purchases/<id>/post-to-stock` | for purchases saved with `add_to_stock=false` |
| GET | `stock` | filters `search, product, low=1, in_stock=1` |
| GET/PUT | `stock/<id>` | PUT `{pricing_method: FIXED|PERCENTAGE, selling_rate, markup_percent}` |
| POST | `stock/manual-entry` | `{product_id, area_id, movement_type: OPENING|DAMAGE|ADJUSTMENT, quantity, unit_cost, date, reason}` |
| GET | `stock/movements` | stock ledger; filters `product, type, date_from, date_to` |

## Sales & udhar
| Method | Path | Notes |
|---|---|---|
| GET/POST | `sales` | POST `{sale_date, area_id, customer_id|null, channel: DOOR_TO_DOOR|WHOLESALE|ONLINE, order_ref, from_master, payment_mode: CASH|UPI|BANK|MIXED|UDHAR, paid_mode (how the paid part of a MIXED bill came in), amount_paid (MIXED), confirm_over_limit, items:[{product_id, quantity, discount, selling_rate?}]}`; list filter `channel`. See *Selling channels* below. A 400 with `code: credit_limit_exceeded` means: ask, then resend with `confirm_over_limit: true` |
| GET | `sales/<id>` | bill + items (+ customer's balance) — also used for the printable invoice |
| GET/POST | `sale-returns` | `{sale_id, return_date, reason, refund_paid, items:[{sale_item_id, quantity}]}` |
| GET/POST | `payments` | udhar collection `{customer_id, amount, mode, payment_date, remarks}` |
| GET | `udhar` | outstanding per customer with ageing 0–30 / 31–60 / 60+ days and totals per area |

## Settlements
| Method | Path | Notes |
|---|---|---|
| GET/POST | `settlements` | POST `{area_id, period (any date in month), user_id?}` |
| GET/PUT | `settlements/<id>` | PUT `{actual_cash, remarks}` (draft only) |
| POST | `settlements/<id>/stock-counts` | `[{id, actual_qty}]` |
| POST/DELETE | `settlements/<id>/adjustments` | `{reason, amount, customer_id?, note}` / `{id}` |
| POST | `settlements/<id>/recalculate` · `submit` · `approve` · `unlock` (`{reason}`) · `relock` | |

## Master stock → packing → dispatch
Purchases land in **master stock** (a hidden warehouse "area"); packing turns bulk (kg) into packets; a supervisor dispatches packets to an area; executives sell from **area stock** (`stock`).
| Method | Path | Notes |
|---|---|---|
| GET | `master-stock` | `search, product, in_stock, low`; rows include `parent_product_id` / `pack_weight` (null = bulk) |
| GET | `master-stock/movements` | master ledger; types `PURCHASE, PACK_OUT, PACK_IN, TRANSFER_OUT, DAMAGE, ADJUSTMENT` |
| GET | `packing/options` | pack products with their bulk product, kg available and average cost |
| GET/POST | `packing` | POST `{run_date, pack_product_id, packs, wastage_kg, material_cost_per_pack, notes}`. Bulk out (`packs x pack_weight + wastage` kg), packs in at cost `(kg_used x bulk cost + packs x material) / packs` |
| GET/POST | `dispatches` | POST `{dispatch_date, area_id, notes, items:[{product_id, quantity}]}` — master → area at cost (`TRANSFER_OUT` / `TRANSFER_IN`). Needs `dispatch.create` and access to the area. A new area stock row takes its selling rate from the product's Rates card |
| GET | `dispatches/<id>` | header + items |
| POST | `sales` | may carry `new_customer: {name, phone, address}` instead of `customer_id`: the customer is created in the bill's area (credit limit 0), a duplicate phone in that area is rejected |
| | `products` | a pack product has `parent_product_id` + `pack_weight` (kg per pack); `?kind=BULK|PACK` |
| | `purchases` | no `area_id`: purchases always go to master stock |

## Expenses, payroll, profit & loss
| Method | Path | Notes |
|---|---|---|
| GET/POST | `expenses` | filters `date_from, date_to, category, area, search`. POST `{expense_date, category, amount, area_id|null, payment_mode: CASH|UPI|BANK, paid_to, notes}`. `area_id: null` = head office (admin only; head-office rows, incl. all salaries, are visible to admins only). Category `SALARY` can't be entered here |
| GET | `expenses/summary` | `{total, by_category:[{category,total,n}]}` for the same filters |
| GET/PUT/DELETE | `expenses/<id>` | rows created by paying a salary (`payroll_id` set) can't be edited or deleted |
| GET | `payroll` | `?period=YYYY-MM-01, status=PENDING|PAID, search` — admin only |
| GET | `payroll/totals` | `?period` → employees, base_salary, bonus, deduction, net_pay, paid, pending |
| POST | `payroll/generate` | `{period}` creates a PENDING row per active user with `monthly_salary > 0` (idempotent; not for future months) |
| PUT/DELETE | `payroll/<id>` | PUT `{bonus, deduction, notes}`; pending rows only. net_pay = salary + bonus − deduction |
| POST | `payroll/<id>/pay` · `payroll/pay-all` | `{paid_on, payment_mode}` (+ `period` for pay-all). Marks PAID and writes a `SALARY` expense in the same transaction |
| GET | `profit-loss` | `?range/date_from/date_to, area` → `summary` (same figures as the dashboard) + `expenses_by_category`. Net profit = gross profit + stock losses + settlement adjustments − expenses |

## Dashboard, reports, audit
| Method | Path | Notes |
|---|---|---|
| GET | `dashboard` | `?range=today|week|month|year` or `date_from/date_to`, `area` |
| GET | `reports/<name>` | `area-wise, top-products, sales-trend, salesperson-wise, purchase-vs-sales`; add `export=csv` for a file |
| GET | `audit` | filters `action, entity, user, date_from, date_to` |
| GET | `health`, `health/stock` | DB check; stock-vs-ledger mismatches (should be empty) |

## Selling channels: door to door, wholesale, online
The same product has a different **rate** and **minimum order quantity (MOQ)** in each channel.
| Method | Path | Notes |
|---|---|---|
| GET | `channels` | the three channels with `min_order_value` (minimum bill), `allow_udhar`, `is_active` |
| PUT | `channels/<code>` | `{min_order_value, allow_udhar, is_active}` (`rates.edit`); door to door can't be switched off |
| GET | `channel-rates` | every product with `d2d_rate/_moq`, `wholesale_rate/_moq`, `online_rate/_moq` and its cost; filters `search, kind=BULK|PACK, missing=1` |
| PUT | `channel-rates/<product_id>` | `{"WHOLESALE": {"sell_rate": 975, "min_qty": 10}, "ONLINE": {...}, "DOOR_TO_DOOR": null}` — `null` removes a channel's rate; channels not mentioned are untouched |
| GET | `sales/catalog` | what can be billed: `?area=<id>&channel=&source=area|master&search=` → in-stock products with `rate`, `min_qty`, `quantity` |

Billing rules enforced on `POST sales`:
* **Door to door** — sold from the area's stock at the area's own Stock price (falls back to the channel rate); walk-in allowed.
* **Wholesale** — needs a customer marked `WHOLESALE`; wholesale rate + MOQ per product; bill must reach the channel's minimum bill value; credit (udhar) allowed.
* **Online** — needs a customer and an `order_ref`; online rate; paid in full (no udhar).
* `from_master: true` (wholesale / online, needs `master_stock.edit`) serves the goods from **master stock**; the sale is booked to `area_id`. Returns put the goods back where they came from.
* A bill below an MOQ, below the channel's minimum bill value, or with a rate the role may not change is refused (400 / 403). Only `sales.edit` roles may override the rate.

## Master stock entries and overhead costing
| Method | Path | Notes |
|---|---|---|
| POST | `master-stock/manual-entry` | warehouse opening stock / damage / count correction: `{product_id, movement_type: OPENING|DAMAGE|ADJUSTMENT, quantity, unit_cost, date, reason}` (`master_stock.create`) |
| GET | `packing/costs` | expenses (wrapper, labour, electricity, …) with an unallocated part that can be added to product cost (not salaries / marketing) |
| POST | `packing` | also takes `overheads: [{expense_id, amount?}]` (omit `amount` = everything still unallocated, needs `expenses.edit`). Pack cost = `(kg_used × bulk cost + packs × material_cost_per_pack + overheads) / packs`. The allocated part is **not** counted again as a running expense in the dashboard / profit & loss — it reaches profit through cost of goods sold. An expense with an allocated part can't be edited or deleted |

`GET dashboard` also returns `channel_wise` (sales, gross profit, bills, udhar per channel); `GET reports/channel-wise` is the same as CSV.
