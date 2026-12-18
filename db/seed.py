"""Load sample data.

    python db/seed.py             full sample data (only on an empty database, run after migrate)
    python db/seed.py --channels  top-up for an EXISTING database: supplier types, wholesale shops, wholesale / door-to-door /
                                  online rates and MOQ, overhead-costed packing, wholesale and online sales dated today

1. db/seed/*.sql            → areas, bulk + packed products, distributors, customers (plain SQL)
2. users                    → created with hashed passwords
3. business transactions    → sent through the real API (purchase → master stock → packing → dispatch → sales, udhar, returns,
                              assets, settlements, payroll, expenses) so stock, ledger and profit stay consistent.

"""
import itertools
import os
import random
import sys
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

import django  # noqa: E402

django.setup()

import psycopg  # noqa: E402
from django.conf import settings  # noqa: E402
from django.core.cache import cache  # noqa: E402
from django.test import Client  # noqa: E402

from api import db  # noqa: E402
from api.auth import hash_password  # noqa: E402

random.seed(42)
TODAY = date.today()
# every bill is dated in the previous full month (November 2026 when today is in December 2026)
START = (TODAY.replace(day=1) - timedelta(days=1)).replace(day=1)
END = TODAY.replace(day=1) - timedelta(days=1)

def _env(name):
    value = os.environ.get(name, "").strip()
    if not value:
        sys.exit(f"{name} is empty in .env — run ./build_db.sh to generate it.")
    return value


ADMIN_USER = os.environ.get("SEED_ADMIN_USERNAME", "").strip() or "admin"
ADMIN_PASSWORD = _env("SEED_ADMIN_PASSWORD")
USER_PASSWORD = _env("SEED_USER_PASSWORD")


def password_for(username):
    return ADMIN_PASSWORD if username == ADMIN_USER else USER_PASSWORD


# 20 township areas around Patna, all selling dry fruits (door-to-door plan: UPI on delivery, no udhaar).
DRY_CODES = ["DNP", "PHS", "DGH", "KKB", "PTC", "BOR", "RJN", "KRJ", "PTL", "GRD",
             "BLY", "ASK", "FRZ", "EXB", "HNN", "ANS", "RJV", "SGN", "KHG", "GLR"]

_FIRST = ["Priya", "Rohit", "Anjali", "Sandeep", "Amit", "Pooja", "Vikash", "Sonu", "Neha", "Rakesh", "Manoj", "Kavita",
          "Suresh", "Ritu", "Arun", "Meena", "Deepak", "Sunita", "Ajay", "Rekha", "Pankaj", "Nisha", "Ravi", "Komal", "Gaurav"]
_LAST = ["Sinha", "Kumar", "Verma", "Roy", "Singh", "Yadav", "Paswan", "Mehta", "Jha", "Prasad", "Mishra", "Gupta", "Sharma"]
_n = iter(range(1000))


def _name():
    i = next(_n)
    return f"{_FIRST[i % len(_FIRST)]} {_LAST[(i * 5 + i // len(_FIRST)) % len(_LAST)]}"


def _group(prefix, count, role, codes, per=None, spread=None):
    """count users 'prefix1..N'; either `per` consecutive areas each, or spread the areas round-robin."""
    users = []
    for i in range(count):
        mine = codes[i * per:(i + 1) * per] if per else codes[i::count]
        users.append((f"{prefix}{i + 1:02d}" if count > 9 else f"{prefix}{i + 1}", _name(), role, mine))
    return users


# Team: 1 executive per area (sells + approves the area's settlement), 1 packer and 1 supervisor per 5 areas.
# No drivers, no loaders.  Monthly salary: executive 12,000 · packer 12,000 · supervisor 16,000.
SALARY = {"EXECUTIVE": 12000, "EMPLOYEE": 12000, "SUPERVISOR": 16000, "ADMIN": 0}
DF_EXEC = _group("df_exec", 20, "EXECUTIVE", DRY_CODES, per=1)
DF_SUP = _group("df_sup", 4, "SUPERVISOR", DRY_CODES, per=5)
DF_PACKER = _group("df_packer", 4, "EMPLOYEE", DRY_CODES, per=5)   # the app has no packer role: employees do the packing

USERS = [(ADMIN_USER, "Owner", "ADMIN", [])] + DF_EXEC + DF_SUP + DF_PACKER


def _by_area(users):
    return {code: u[0] for u in users for code in u[3]}


# executives do the selling (by customer and area); the same executive approves that area's month-end settlement
SELLER_BY_AREA = _by_area(DF_EXEC)
EXEC_BY_AREA = SELLER_BY_AREA
SUP_BY_AREA = _by_area(DF_SUP)

# sku → (buying rate, selling rate) in ₹ per kg — mid-points of the "Dry Fruit Door-to-Door Plan" artifact.
CATALOG = {
    "DF-BADAM": (800, 1050), "DF-KAJU": (900, 1175), "DF-KISHMISH": (325, 465), "DF-MAKHANA": (850, 1200),
    "DF-AKHROT": (1050, 1425), "DF-PISTA": (1250, 1600), "DF-ANJEER": (1100, 1450), "DF-KHAJOOR": (250, 375),
    "DF-CHUHARA": (300, 425), "DF-KHUBANI": (600, 825), "DF-SEEDMIX": (450, 675),
}
PACK_KG = Decimal("0.25")   # every dry fruit is sold as a 250 g pack
BILL_MIN, BILL_MAX = Decimal("1500"), Decimal("1600")

# Packed products made from each bulk item (see db/seed/01_masters.sql): a 250 g packet of every dry fruit, plus a
# 1 kg family pack of the five most popular ones (₹10 a kg cheaper than buying loose 250 g packets).
FAMILY = ["DF-BADAM", "DF-KAJU", "DF-KISHMISH", "DF-MAKHANA", "DF-KHAJOOR"]


def pack_sku(sku, family=False):
    return f"{sku}-FAM" if family else f"{sku}-250"


PACK_WEIGHT, PACK_SELL, BULK_OF = {}, {}, {}
for _sku, (_buy, _sell) in CATALOG.items():
    PACK_WEIGHT[pack_sku(_sku)] = PACK_KG
    PACK_SELL[pack_sku(_sku)] = (PACK_KG * _sell).quantize(Decimal("0.01"))
    BULK_OF[pack_sku(_sku)] = _sku
for _sku in FAMILY:
    PACK_WEIGHT[pack_sku(_sku, True)] = Decimal("1")
    PACK_SELL[pack_sku(_sku, True)] = Decimal(CATALOG[_sku][1] - 10)
    BULK_OF[pack_sku(_sku, True)] = _sku


def bill_combos():
    """Every set of 7 or 8 dry fruits whose 250 g packs add up to ₹1,500–1,600."""
    combos = []
    for n in (7, 8):
        for c in itertools.combinations(CATALOG, n):
            total = sum((PACK_KG * CATALOG[k][1]).quantize(Decimal("0.01")) for k in c)
            if BILL_MIN <= total <= BILL_MAX:
                combos.append(c)
    return combos


# every dry fruit comes from its own manufacturer / distributor
SUPPLIER_OF = {
    "DF-BADAM": "Khari Baoli Badam House", "DF-KAJU": "Panruti Cashew Processors",
    "DF-KISHMISH": "Marufganj Kishmish Wholesale", "DF-MAKHANA": "Darbhanga Makhana Producers",
    "DF-AKHROT": "Kashmir Walnut Exports", "DF-PISTA": "Khari Baoli Pista Importers",
    "DF-ANJEER": "Pune Anjeer Farms", "DF-KHAJOOR": "Patna City Khajoor Merchants",
    "DF-CHUHARA": "Patna City Chuhara Traders", "DF-KHUBANI": "Ladakh Khubani Growers",
    "DF-SEEDMIX": "Marufganj Seed Mix Packers",
}


def make_purchase(admin, products, dist_by_name, day, supplier, bill, pay="full", qty=None, add_to_stock=True):
    """One bill from one supplier, received into MASTER stock. qty: {bulk sku: kg}. pay: full | half | none."""
    dist = dist_by_name[supplier]
    items = []
    for sku, kg in (qty or {}).items():
        if SUPPLIER_OF[sku] != supplier:
            continue
        drift = Decimal(str(round(random.uniform(0.97, 1.04), 3)))
        items.append({"product_id": products[sku]["id"], "quantity": str(kg),
                      "buying_rate": str((Decimal(CATALOG[sku][0]) * drift).quantize(Decimal("0.01"))),
                      "tax_percent": "5",   # dry fruits 5% GST
                      "discount": "0"})
    if not items:
        return None
    q = Decimal("0.01")
    total = Decimal("0")
    for i in items:  # same rounding as the server: per-line gross, then per-line tax
        gross = (Decimal(i["quantity"]) * Decimal(i["buying_rate"])).quantize(q, rounding=ROUND_HALF_UP)
        total += gross + (gross * Decimal(i["tax_percent"]) / 100).quantize(q, rounding=ROUND_HALF_UP)
    paid = total if pay == "full" else (total / 2).quantize(Decimal("1")) if pay == "half" else Decimal("0")
    body = {"purchase_date": day.isoformat(), "distributor_id": dist["id"], "payment_mode": "BANK",
            "amount_paid": str(paid), "bill_number": bill, "add_to_stock": add_to_stock, "items": items,
            "notes": "Seed purchase"}
    return admin.post("/api/v1/purchases", body)


def r5(x):
    """Round a rate to the nearest ₹5 (shop-friendly prices)."""
    return (Decimal(x) / 5).quantize(Decimal("1"), rounding=ROUND_HALF_UP) * 5


def set_channel_rates(admin, products):
    """Door-to-door / wholesale / online rate + MOQ for every bulk item and pack.
    wholesale = bulk: cost + ~22% (MOQ 10 kg); packs: 5% under the door-to-door price (MOQ 20 packets / 10 family packs), online = door-to-door price + 6% (MOQ 1)."""
    for sku, (buy, sell) in CATALOG.items():
        ws_kg, on_kg = r5(Decimal(buy) * Decimal("1.22")), r5(Decimal(sell) * Decimal("1.06"))
        admin.put(f"/api/v1/channel-rates/{products[sku]['id']}", {
            "WHOLESALE": {"sell_rate": str(ws_kg), "min_qty": "10"}, "ONLINE": {"sell_rate": str(on_kg), "min_qty": "1"}})
    for psku, w in PACK_WEIGHT.items():
        sku = BULK_OF[psku]
        buy, sell = CATALOG[sku]
        ws_kg, on_kg = r5(Decimal(buy) * Decimal("1.22")), r5(Decimal(sell) * Decimal("1.06"))
        fam = w >= 1
        admin.put(f"/api/v1/channel-rates/{products[psku]['id']}", {
            "DOOR_TO_DOOR": {"sell_rate": str(PACK_SELL[psku]), "min_qty": "1"},
            "WHOLESALE": {"sell_rate": str((PACK_SELL[psku] * Decimal("0.95")).quantize(Decimal("1"))), "min_qty": "10" if fam else "20"},
            "ONLINE": {"sell_rate": str((on_kg * w - (10 if fam else 0)).quantize(Decimal("0.01"))), "min_qty": "1"}})


def spread(total, weights):
    """Split `total` rupees over the weights in proportion; paise-exact (the last share takes the rounding)."""
    out, left, wsum = [], Decimal(total), sum(weights)
    for i, wgt in enumerate(weights):
        part = left if i == len(weights) - 1 else (Decimal(total) * wgt / wsum).quantize(Decimal("0.01"))
        out.append(part)
        left -= part
    return out


def channel_demo(admin, sellers, products, dist_by_name, areas, customers_of, day, tag):
    """Wholesale, online and overhead-costing sample data. `sellers` = {area code: Api of that area's executive}."""
    random.seed(7)
    codes = [c for c in areas if c in sellers][:6]       # areas that get online stock / wholesale deals
    print("    e) channels: rates + MOQ for door-to-door / wholesale / online")
    set_channel_rates(admin, products)

    print("    f) wholesale + online stock: more bulk bought from the suppliers, then packed with overheads and dispatched")
    for n, supplier in enumerate(dict.fromkeys(SUPPLIER_OF.values())):
        # 150 kg of every item for wholesale deals + what the online packs need; some bills paid, some part-paid, some due
        make_purchase(admin, products, dist_by_name, day, supplier, f"W{n + 1:02d}-{tag}",
                      "full" if n % 3 == 2 else "half" if n % 3 == 0 else "none", {sku: 150 for sku in CATALOG})
    packs_each = 8                                       # 250 g packets of every item per online area
    e_wrap = admin.post("/api/v1/expenses", {"expense_date": day.isoformat(), "category": "PACKING", "amount": "4000",
                                             "payment_mode": "BANK", "paid_to": "Marufganj Packaging",
                                             "notes": f"Pouches and labels for online packs ({tag})"})
    e_lab = admin.post("/api/v1/expenses", {"expense_date": day.isoformat(), "category": "LABOUR", "amount": "3000",
                                            "payment_mode": "CASH", "paid_to": "Packing ladies",
                                            "notes": f"Labour for online packs ({tag})"})
    skus = list(CATALOG)
    kg_run = [len(codes) * packs_each * PACK_KG for _ in skus]
    shares = {e["id"]: spread(amt, kg_run) for e, amt in ((e_wrap, "4000"), (e_lab, "3000"))}
    for i, sku in enumerate(skus):
        admin.post("/api/v1/packing", {"run_date": day.isoformat(), "pack_product_id": products[pack_sku(sku)]["id"],
                                       "packs": len(codes) * packs_each, "wastage_kg": "0.5",
                                       "overheads": [{"expense_id": eid, "amount": str(sh[i])} for eid, sh in shares.items()],
                                       "notes": "Online stock, wrapper + labour added to cost"})
    for code in codes:
        admin.post("/api/v1/dispatches", {"dispatch_date": day.isoformat(), "area_id": areas[code], "notes": "Online stock",
                                          "items": [{"product_id": products[pack_sku(sku)]["id"], "quantity": str(packs_each)} for sku in skus]})

    print("    g) wholesale: shops buy bulk from master stock, part on credit")
    bills = 0
    for code in codes:
        shops = customers_of(areas[code])
        for k, shop in enumerate(shops):
            picks = random.sample(skus, 3)
            items = [{"product_id": products[sku]["id"], "quantity": str(random.choice([10, 12, 15, 20]))} for sku in picks]
            ws_rate = {sku: r5(Decimal(CATALOG[sku][0]) * Decimal("1.22")) for sku in picks}
            total = sum(Decimal(it["quantity"]) * ws_rate[sku] for it, sku in zip(items, picks))
            paid = (total * Decimal(random.choice(["0.4", "0.5", "0.6", "1"]))).quantize(Decimal("1"))
            body = {"sale_date": day.isoformat(), "area_id": areas[code], "customer_id": shop["id"], "channel": "WHOLESALE",
                    "from_master": True, "order_ref": f"PO-{code}-{k + 1}", "items": items, "notes": "Bulk order",
                    "payment_mode": "MIXED" if paid < total else "BANK", "paid_mode": "CASH" if (bills % 4 == 0) else "BANK",
                    **({"amount_paid": str(paid)} if paid < total else {})}
            sellers[code].post("/api/v1/sales", body)
            bills += 1
            if paid < total and k == 0:      # the first shop clears part of its udhar later in the month
                sellers[code].post("/api/v1/payments", {"customer_id": shop["id"], "amount": str((total - paid) / 2 // 1),
                                                        "mode": "BANK", "payment_date": day.isoformat(),
                                                        "remarks": "Part payment against wholesale bills"})
    print(f"       {bills} wholesale bills")

    print("    h) online: orders at the online rate from area stock")
    n_online = 0
    for code in codes:
        pool = customers_of(areas[code], retail_only=True)
        for k in range(packs_each):
            picks = [skus[(k * 2) % len(skus)], skus[(k * 2 + 1) % len(skus)]]
            cust = pool[k % len(pool)]
            sellers[code].post("/api/v1/sales", {
                "sale_date": day.isoformat(), "area_id": areas[code], "customer_id": cust["id"], "channel": "ONLINE",
                "payment_mode": "UPI", "order_ref": f"WEB-{day:%y%m%d}-{code}-{k + 1:02d}",
                "items": [{"product_id": products[pack_sku(sku)]["id"], "quantity": "1"} for sku in picks]})
            n_online += 1
    print(f"       {n_online} online orders")


class Api:
    def __init__(self, username, password):
        cache.clear()  # reset throttles between logins
        self.c = Client(HTTP_HOST="localhost")
        r = self.c.post("/api/v1/auth/login", {"username": username, "password": password},
                        content_type="application/json")
        assert r.status_code == 200, (username, r.content)
        self.h = {"HTTP_AUTHORIZATION": f"Bearer {r.json()['access']}"}
        self.user = r.json()["user"]

    def get(self, url, **params):
        cache.clear()  # the seed makes thousands of calls; don't let the API rate limit (600/min) throttle it
        r = self.c.get(url, params, **self.h)
        assert r.status_code == 200, (url, r.content)
        return r.json()

    def post(self, url, data, ok=(200, 201), quiet=False):
        cache.clear()  # the seed makes thousands of calls; don't let the API rate limit (600/min) throttle it
        r = self.c.post(url, data, content_type="application/json", **self.h)
        if r.status_code not in ok:
            if quiet:
                return None
            raise AssertionError((url, r.status_code, r.content[:400]))
        return r.json()

    def put(self, url, data):
        cache.clear()  # the seed makes thousands of calls; don't let the API rate limit (600/min) throttle it
        r = self.c.put(url, data, content_type="application/json", **self.h)
        assert r.status_code == 200, (url, r.content)
        return r.json()


def load_sql_seed():
    with psycopg.connect(settings.DATABASE_URL, autocommit=True) as conn:
        if conn.execute("SELECT count(*) FROM users").fetchone()[0]:
            sys.exit("Database already has users — seed skipped. Use ./build_db.sh --fresh to start over.")
        for f in sorted((ROOT / "db" / "seed").glob("*.sql")):
            print(f"  loading {f.name}")
            with conn.transaction():
                conn.execute(f.read_text())


def create_users():
    with db.session():
        areas = {r["code"]: r["id"] for r in db.all("accounts.list_areas", all=True, area_ids=[], q=None,
                                                    is_active=None, limit=100, offset=0)}
        roles = {r["code"]: r["id"] for r in db.all("accounts.list_roles")}
        admin_id = None
        for username, name, role, codes in USERS:
            uid = db.scalar("accounts.insert_user", username=username,
                            password_hash=hash_password(password_for(username)),
                            full_name=name, email=f"{username}@example.com", phone="", role_id=roles[role],
                            monthly_salary=SALARY[role], created_by=admin_id)
            admin_id = admin_id or uid
            if codes:
                db.execute("accounts.add_user_areas", user_id=uid, area_ids=[areas[c] for c in codes])
    return areas


def daterange(d1, d2):
    d = d1
    while d <= d2:
        yield d
        d += timedelta(days=1)


def main():
    print("1/4 master data")
    load_sql_seed()
    print("2/4 users")
    areas = create_users()
    pw = {u[0]: password_for(u[0]) for u in USERS}
    admin = Api(ADMIN_USER, pw[ADMIN_USER])
    seller_api = {u: Api(u, pw[u]) for u in set(SELLER_BY_AREA.values())}
    sellers = {code: seller_api[u] for code, u in SELLER_BY_AREA.items()}

    products = {p["sku"]: p for p in admin.get("/api/v1/products", page_size=100)["results"]}
    distributors = admin.get("/api/v1/distributors")["results"]
    customers, page = [], 1
    while True:  # 4,000 customers, 200 a page
        batch = admin.get("/api/v1/customers", page_size=200, page=page)["results"]
        customers += batch
        if len(batch) < 200:
            break
        page += 1
    cust_by_area, shops_by_area = {}, {}
    for c in customers:
        (shops_by_area if c["customer_type"] == "WHOLESALE" else cust_by_area).setdefault(c["area_id"], []).append(c)

    print("3/4 transactions (purchases, pricing, sales, returns) — takes a few minutes")

    dist_by_name = {d["name"]: d for d in distributors}
    assert set(SUPPLIER_OF.values()) <= set(dist_by_name), "supplier missing from db/seed/01_masters.sql"

    def purchase(day, supplier, bill, pay="full", qty=None, add_to_stock=True):
        return make_purchase(admin, products, dist_by_name, day, supplier, bill, pay, qty, add_to_stock)

    # ---- plan every customer's bill first, so purchase → packing → dispatch can cover exactly what will be sold ----
    combos = bill_combos()
    print(f"    {len(combos)} possible 250 g bills of 7-8 dry fruits worth ₹1,500-1,600")
    days = [START + timedelta(days=d) for d in range(1, (END - START).days + 1)]   # 2nd .. last day of the month
    plan, need = [], {code: {sku: 0 for sku in CATALOG} for code in areas}        # need[area][bulk sku] = 250 g packets
    area_code = {v: k for k, v in areas.items()}
    for area_id, pool in cust_by_area.items():
        code = area_code[area_id]
        random.shuffle(pool)
        for k, cust in enumerate(pool):                 # 200 customers → ~7 bills a day in each area
            combo = random.choice(combos)
            udhar = random.randint(5, 10) if random.random() < 0.4 else 0   # ₹5-10 left unpaid, never more
            cash = random.random() < 0.15                                    # most pay by UPI on delivery, some in cash
            plan.append((days[k % len(days)], code, cust, combo, udhar, cash))
            for sku in combo:
                need[code][sku] += 1
    plan.sort(key=lambda x: (x[0], x[1]))

    # what each area is sent: its 250 g packets (+5% and 2 spare) and 3 family packs of the popular items
    send = {code: {pack_sku(sku): int(n * 1.05) + 2 for sku, n in need[code].items()} for code in areas}
    for code in areas:
        for sku in FAMILY:
            send[code][pack_sku(sku, True)] = 3
    packs_total = {}
    for code in areas:
        for psku, n in send[code].items():
            packs_total[psku] = packs_total.get(psku, 0) + n
    bulk_kg = {}                                       # kg of each bulk item the packing will use (+1% wastage)
    for psku, n in packs_total.items():
        sku = BULK_OF[psku]
        bulk_kg[sku] = bulk_kg.get(sku, Decimal(0)) + n * PACK_WEIGHT[psku] * Decimal("1.01")

    print("    a) purchase: every supplier delivers to MASTER stock")
    for n, supplier in enumerate(dict.fromkeys(SUPPLIER_OF.values())):
        pay = "full" if n % 3 == 0 else "half" if n % 3 == 1 else "none"   # some bills paid, some part-paid, some due
        qty = {sku: int(kg * Decimal("1.03")) + 2 for sku, kg in bulk_kg.items()}   # +3% and 2 kg spare
        bill = purchase(START, supplier, f"S{n + 1:02d}-{START:%y%m}", pay, qty)
        if pay == "half" and n < 4 and bill:   # the first part-paid bills are cleared later in the month (supplier payment)
            admin.post(f"/api/v1/purchases/{bill['id']}/payments", {"amount": str(bill["balance_due"]), "mode": "BANK",
                                                                     "payment_date": (START + timedelta(days=15)).isoformat(),
                                                                     "remarks": "Balance paid"})

    # rate cards: buy / sell per packet. A new area stock row takes its selling price from here when stock is dispatched.
    for psku, w in PACK_WEIGHT.items():
        sku = BULK_OF[psku]
        buy, sell = CATALOG[sku][0], PACK_SELL[psku]
        admin.post("/api/v1/rates", {"product_id": products[psku]["id"], "buy_rate": str((Decimal(buy) * w).quantize(Decimal("0.01"))),
                                     "sell_rate": str(sell), "wastage_percent": "1",
                                     "packing_charge": "8" if w >= 1 else "4", "delivery_charge": "0",
                                     "notes": "Seed rate card"})

    print("    b) packing: bulk becomes 250 g packets / family packs; wrapper, labour and electricity are added to their cost")
    # These running costs are recorded as Expenses first, then moved into product cost run by run (in proportion to the kg
    # packed). The allocated part is no longer a running expense: it reaches profit through cost of goods sold.
    def hq_expense(day, category, amount, paid_to, notes="", mode="CASH"):
        return admin.post("/api/v1/expenses", {"expense_date": day.isoformat(), "category": category, "amount": str(amount),
                                               "area_id": None, "payment_mode": mode, "paid_to": paid_to, "notes": notes})

    e_wrap = hq_expense(START, "PACKING", 40000, "Marufganj Packaging", "250 g pouches, boxes, labels", "BANK")
    e_lab = hq_expense(START + timedelta(days=1), "LABOUR", 30000, "Packing team", "Packing labour for the month's packets", "CASH")
    e_elec = hq_expense(START + timedelta(days=9), "ELECTRICITY", 6200, "BSPHCL", "Godown electricity bill", "UPI")
    runs = sorted(packs_total.items())
    kg_of = [n * PACK_WEIGHT[psku] for psku, n in runs]
    alloc = {e["id"]: spread(amt, kg_of) for e, amt in ((e_wrap, 40000), (e_lab, 30000), (e_elec, 4000))}   # 4,000 of the 6,200 power bill is packing machines
    for i, (psku, n) in enumerate(runs):
        w = PACK_WEIGHT[psku]
        admin.post("/api/v1/packing", {
            "run_date": START.isoformat(), "pack_product_id": products[psku]["id"], "packs": n,
            "wastage_kg": str((n * w * Decimal("0.01")).quantize(Decimal("0.001"))),
            "overheads": [{"expense_id": eid, "amount": str(sh[i])} for eid, sh in alloc.items() if sh[i] > 0],
            "notes": "Wrapper, labour and electricity added to cost"})

    print("    c) dispatch: supervisors send packed stock to their areas")
    sup_api = {u: Api(u, pw[u]) for u in set(SUP_BY_AREA.values())}
    for code, area_id in areas.items():
        sup_api[SUP_BY_AREA[code]].post("/api/v1/dispatches", {
            "dispatch_date": START.isoformat(), "area_id": area_id, "notes": "Month opening stock",
            "items": [{"product_id": products[psku]["id"], "quantity": str(n)} for psku, n in send[code].items()]})

    print("    d) sales: executives bill from their area stock")
    sale_ids, billed = {}, Decimal(0)
    for n, (day, code, cust, combo, udhar, cash) in enumerate(plan, 1):
        items = [{"product_id": products[pack_sku(sku)]["id"], "quantity": "1"} for sku in combo]
        total = sum(PACK_SELL[pack_sku(sku)] for sku in combo)
        assert BILL_MIN <= total <= BILL_MAX
        body = {"sale_date": day.isoformat(), "area_id": areas[code], "customer_id": cust["id"], "items": items,
                "payment_mode": "MIXED" if udhar else "CASH" if cash else "UPI", "paid_mode": "CASH" if cash else "UPI"}
        if udhar:   # part-paid: ₹5-10 stays as udhar (within the customer's ₹10 credit limit)
            body["amount_paid"] = str(total - udhar)
        s = sellers[code].post("/api/v1/sales", body)
        sale_ids.setdefault(code, []).append((s, udhar))
        billed += total
        if n % 500 == 0:
            print(f"    {n}/{len(plan)} bills, ₹{billed:,.0f}")

    def customers_of(area_id, retail_only=False):
        if retail_only:
            return cust_by_area[area_id]
        return shops_by_area[area_id]

    print("    wholesale / online / overhead costing")
    channel_demo(admin, sellers, products, dist_by_name, areas, customers_of, END, f"{END:%y%m}")

    # a few returns and a damage entry
    for code in ("DNP", "PHS"):
        s = next(x for x, udhar in sale_ids[code] if not udhar)
        detail = admin.get(f"/api/v1/sales/{s['id']}")
        it = detail["items"][0]
        admin.post("/api/v1/sale-returns", {"sale_id": s["id"], "return_date": s["sale_date"],
                                            "reason": "Damaged packet", "items": [
                                                {"sale_item_id": it["id"], "quantity": "1"}]})
    admin.post("/api/v1/stock/manual-entry", {"product_id": products[pack_sku("DF-KHAJOOR")]["id"], "area_id": areas["DNP"],
                                              "movement_type": "DAMAGE", "quantity": "2",
                                              "date": (TODAY - timedelta(days=3)).isoformat(),
                                              "reason": "Moisture damage in godown"})
    # one purchase saved WITHOUT the add-to-stock checkbox → shows "Post to stock" in the UI
    purchase(TODAY, "Patna City Khajoor Merchants", f"DF-{TODAY:%y%m%d}", "none",
             {"DF-KHAJOOR": 5}, add_to_stock=False)

    print("4/4 assets and month-end settlement")
    cats = {c["name"]: c["id"] for c in admin.get("/api/v1/asset-categories")}
    users = {u["username"]: u["id"] for u in admin.get("/api/v1/users", page_size=100)["results"]}
    assets = [
        ("Tata Ace Delivery Van", "VEH-001", "Vehicle", "DNP", 610000, 400, 700, "ACTIVE", DF_SUP[0][0]),
        ("Bajaj Maxima Cargo", "VEH-002", "Vehicle", "PHS", 285000, 200, 20, "ACTIVE", DF_SUP[1][0]),
        ("Electronic Weighing Scale", "MAC-001", "Machine", "DNP", 14500, 300, 65, "ACTIVE", None),
        ("Weighing Scale 2", "MAC-002", "Machine", "PHS", 13800, 500, -20, "DAMAGED", None),
        ("Billing Laptop", "COMP-001", "Computer", "DNP", 52000, 250, 115, "ACTIVE", DF_EXEC[0][0]),
        ("Thermal Printer", "COMP-002", "Computer", "PHS", 9500, 330, 35, "IN_REPAIR", DF_EXEC[1][0]),
        ("Godown Rack Set", "FUR-001", "Furniture", "DGH", 38000, 420, None, "ACTIVE", None),
        ("Inverter + Battery", "ELE-001", "Electrical", "DNP", 24000, 380, 350, "ACTIVE", None),
    ]
    for name, code, cat, area, cost, age, warranty_left, status, user in assets:
        pdate = TODAY - timedelta(days=age)
        body = {"asset_name": name, "asset_code": code, "category_id": cats[cat], "area_id": areas[area],
                "purchase_date": pdate.isoformat(), "purchase_cost": str(cost), "vendor": "Local dealer",
                "serial_number": f"SN{random.randint(100000, 999999)}", "status": status,
                "assigned_to": users.get(user), "location": "Godown" if not user else "",
                "under_warranty": warranty_left is not None}
        if warranty_left is not None:
            body.update(warranty_start_date=pdate.isoformat(),
                        warranty_end_date=(TODAY + timedelta(days=warranty_left)).isoformat())
        a = admin.post("/api/v1/assets", body)
        if status in ("DAMAGED", "IN_REPAIR"):
            admin.post(f"/api/v1/assets/{a['id']}/repairs", {"repair_date": (TODAY - timedelta(days=5)).isoformat(),
                                                             "issue": "Display not working", "cost": "1200",
                                                             "repaired_by": "Service centre",
                                                             "covered_by_warranty": status == "IN_REPAIR"})

    # settle the first month for every area: supervisor prepares, executive approves (maker-checker)
    sup_api = {u: Api(u, pw[u]) for u in set(SUP_BY_AREA.values())}
    sups = {code: sup_api[u] for code, u in SUP_BY_AREA.items()}
    execs = {u: Api(u, pw[u]) for u in set(EXEC_BY_AREA.values())}
    for code, area_id in areas.items():
        sup = sups[code]
        st = sup.post("/api/v1/settlements", {"area_id": area_id, "period": START.isoformat()})
        shortage = Decimal("150") if code == "DNP" and Decimal(st["expected_cash"]) >= 150 else Decimal("0")
        sup.put(f"/api/v1/settlements/{st['id']}", {"actual_cash": str(Decimal(st["expected_cash"]) - shortage),
                                                    "remarks": "Month-end cash count"})
        if code == "DNP" and shortage:
            row = next(r for r in st["stock_counts"] if Decimal(r["expected_qty"]) > 2)
            sup.post(f"/api/v1/settlements/{st['id']}/stock-counts",
                     [{"id": row["id"], "actual_qty": str(Decimal(row["expected_qty"]) - 1)}])
            sup.post(f"/api/v1/settlements/{st['id']}/adjustments",
                     {"reason": "SHORTAGE", "amount": "-150", "note": "Cash short at month end"})
        sup.post(f"/api/v1/settlements/{st['id']}/submit", {})
        execs[EXEC_BY_AREA[code]].post(f"/api/v1/settlements/{st['id']}/approve", {})
    # next month: a draft settlement for Danapur, left open for you to try
    sups["DNP"].post("/api/v1/settlements", {"area_id": areas["DNP"],
                                             "period": (START + timedelta(days=32)).replace(day=1).isoformat()})

    print("5/5 payroll and expenses")
    # November: prepare payroll from each user's monthly salary, one advance recovered, then pay everyone on the last day
    admin.post("/api/v1/payroll/generate", {"period": START.isoformat()})
    row = next(r for r in admin.get("/api/v1/payroll", period=START.isoformat(), search=DF_EXEC[0][0])["results"])
    admin.put(f"/api/v1/payroll/{row['id']}", {"bonus": "0", "deduction": "1000", "notes": "Advance recovered"})
    admin.post("/api/v1/payroll/pay-all", {"period": START.isoformat(), "paid_on": END.isoformat(), "payment_mode": "BANK"})
    # December: prepared and waiting to be paid
    admin.post("/api/v1/payroll/generate", {"period": TODAY.replace(day=1).isoformat()})

    def expense(day, category, amount, paid_to, notes="", area=None, mode="CASH"):
        admin.post("/api/v1/expenses", {"expense_date": day.isoformat(), "category": category, "amount": str(amount),
                                        "area_id": area, "payment_mode": mode, "paid_to": paid_to, "notes": notes})

    d = START
    expense(d, "RENT", 25000, "Godown owner", "Godown rent", mode="BANK")
    expense(d + timedelta(days=4), "INTERNET_PHONE", 1500, "Airtel", "Broadband + phone recharge", mode="UPI")
    expense(d + timedelta(days=14), "MARKETING", 10000, "Local printer", "Pamphlets for colonies", mode="UPI")
    expense(d + timedelta(days=19), "REPAIR", 2400, "Weighing scale service", "Scale calibration", mode="CASH")
    for code, area_id in areas.items():     # petrol for each executive's door-to-door rounds
        expense(END - timedelta(days=1), "FUEL", 3000, "Petrol pump", f"Delivery fuel — {code}", area=area_id)
    expense(TODAY.replace(day=1), "RENT", 25000, "Godown owner", "Godown rent", mode="BANK")

    s = admin.get("/api/v1/dashboard", range="year")["summary"]
    print(f"\nDone. Sales ₹{s['total_sales']} | Purchases ₹{s['total_purchases']} | "
          f"Profit before expenses ₹{s['profit_before_expenses']} | Expenses ₹{s['expenses']} | Net profit ₹{s['net_profit']} | "
          f"Udhar outstanding ₹{s['udhar_outstanding']}")
    print("\nSample logins (passwords are in .env → SEED_ADMIN_PASSWORD / SEED_USER_PASSWORD):")
    for u in USERS:
        print(f"  {u[0]:<12} {u[2]:<11} {'SEED_ADMIN_PASSWORD' if u[0] == ADMIN_USER else 'SEED_USER_PASSWORD'}")


def topup_channels():
    """Add the wholesale / door-to-door / online sample data to a database that already has the older sample data."""
    admin = Api(ADMIN_USER, ADMIN_PASSWORD)
    if admin.get("/api/v1/sales", channel="WHOLESALE")["count"]:
        sys.exit("Wholesale sample data is already there — nothing to do.")
    products = {p["sku"]: p for p in admin.get("/api/v1/products", page_size=100)["results"]}
    areas = {a["code"]: a["id"] for a in admin.get("/api/v1/areas", page_size=100)["results"]}
    print("1/4 supplier types")
    type_of = {"Khari Baoli Badam House": "DISTRIBUTOR", "Panruti Cashew Processors": "MANUFACTURER",
               "Marufganj Kishmish Wholesale": "DISTRIBUTOR", "Darbhanga Makhana Producers": "MANUFACTURER",
               "Kashmir Walnut Exports": "SUPPLIER", "Khari Baoli Pista Importers": "SUPPLIER",
               "Pune Anjeer Farms": "MANUFACTURER", "Patna City Khajoor Merchants": "DISTRIBUTOR",
               "Patna City Chuhara Traders": "SUPPLIER", "Ladakh Khubani Growers": "MANUFACTURER",
               "Marufganj Seed Mix Packers": "MANUFACTURER"}
    dist_by_name = {}
    for d in admin.get("/api/v1/distributors", page_size=100)["results"]:
        if d["name"] in type_of:
            d = admin.put(f"/api/v1/distributors/{d['id']}", {**{k: d[k] for k in ("name", "contact_person", "phone", "email", "address", "gstin", "area_id", "is_active")},
                                                                "supplier_type": type_of[d["name"]]})
        dist_by_name[d["name"]] = d
    assert set(SUPPLIER_OF.values()) <= set(dist_by_name), "the sample suppliers are missing — this isn't the sample database"
    print("2/4 wholesale shops")
    codes = [c for c in DRY_CODES if c in areas][:6]
    shops = {}
    for code in codes:
        have = admin.get("/api/v1/customers", area=areas[code], type="WHOLESALE")["results"]
        for g in range(len(have) + 1, 3):
            have.append(admin.post("/api/v1/customers", {
                "name": f"{['Shree Ganesh', 'Balaji'][g - 1]} {['Dry Fruit Mart', 'Traders'][g - 1]} ({code})", "phone": f"8{areas[code] * 100 + g:09d}",
                "address": f"Shop {g}, Main Market", "area_id": areas[code], "customer_type": "WHOLESALE", "credit_limit": "50000"}))
        shops[areas[code]] = have
    retail = {areas[c]: admin.get("/api/v1/customers", area=areas[c], type="RETAIL", page_size=50)["results"] for c in codes}
    pw = {u[0]: password_for(u[0]) for u in USERS}
    sellers = {c: Api(SELLER_BY_AREA[c], pw[SELLER_BY_AREA[c]]) for c in codes}
    print("3/4 channels, packing with overheads, wholesale and online sales (dated today)")
    channel_demo(admin, sellers, products, dist_by_name, {c: areas[c] for c in codes},
                 lambda area_id, retail_only=False: retail[area_id] if retail_only else shops[area_id], TODAY, f"{TODAY:%y%m%d}")
    print("4/4 done. Open Channel rates & MOQ, Sales (filter by channel), Dashboard and Purchases (supplier dues).")


if __name__ == "__main__":
    if "--channels" in sys.argv:
        topup_channels()
    else:
        main()
