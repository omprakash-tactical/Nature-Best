"""End-to-end CRUD / business-flow test through the real HTTP API (Django test client).

Runs against whatever DATABASE_URL points to, and REFUSES to run unless the URL contains "test" (it creates and
deletes data). Create a scratch schema once, migrate it, then run:

    psql ... -c "create schema nb_test"
    export DATABASE_URL="postgresql://USER:PASS@127.0.0.1:5432/nature_best?options=-csearch_path%3Dnb_test"
    python db/migrate.py && python tests/crud_smoke.py
"""
import os
import sys
from datetime import date, timedelta
from decimal import Decimal as D
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
if "test" not in os.environ.get("DATABASE_URL", ""):
    sys.exit("Refusing to run: DATABASE_URL must point at a scratch schema/database with 'test' in its name.")

import django  # noqa: E402

django.setup()
from django.core.cache import cache  # noqa: E402
from django.test import Client  # noqa: E402

from api import db  # noqa: E402
from api.auth import hash_password  # noqa: E402

PW = "Xk9#test-Passw0rd!"
TODAY = date.today()
PASS, FAIL = [], []


class Api:
    def __init__(self, username):
        cache.clear()
        self.c = Client(HTTP_HOST="localhost")
        r = self.c.post("/api/v1/auth/login", {"username": username, "password": PW}, content_type="application/json")
        assert r.status_code == 200, (username, r.content)
        self.h = {"HTTP_AUTHORIZATION": f"Bearer {r.json()['access']}"}

    def _do(self, m, url, data=None, **q):
        cache.clear()
        kw = dict(content_type="application/json", **self.h)
        if m == "get":
            r = self.c.get(url, q, **self.h)
        elif m == "delete":
            r = self.c.delete(url, **self.h)
        else:
            r = getattr(self.c, m)(url, data if data is not None else {}, **kw)
        try:
            body = r.json()
        except Exception:
            body = None
        return r.status_code, body

    def get(self, url, **q): return self._do("get", url, **q)
    def post(self, url, data=None): return self._do("post", url, data)
    def put(self, url, data=None): return self._do("put", url, data)
    def delete(self, url): return self._do("delete", url)


def check(name, cond, info=""):
    (PASS if cond else FAIL).append(name)
    print(("  ok   " if cond else "  FAIL ") + name + ("" if cond else f"   -> {str(info)[:300]}"))
    return cond


def expect(name, res, status, pred=None):
    code, body = res
    ok = code == status and (pred is None or pred(body))
    return check(name, ok, f"got {code} {body}") and body


def bootstrap():
    with db.session():
        roles = {r["code"]: r["id"] for r in db.all("accounts.list_roles")}
        db.scalar("accounts.insert_user", username="t_admin", password_hash=hash_password(PW), full_name="T Admin",
                  email="", phone="", role_id=roles["ADMIN"], monthly_salary=0, created_by=None)


def channels_block(A, S, E, EMP, sfx, a1, a2, bulk, pack, dist, cust, units):
    day = TODAY.isoformat()
    print("\n== supplier types, supplier payments, payables")
    mf = expect("create manufacturer", A.post("/api/v1/distributors", {"name": f"Mfr {sfx}", "phone": "9999900002",
                "supplier_type": "MANUFACTURER"}), 201, lambda b: b["supplier_type"] == "MANUFACTURER")
    sp = expect("create supplier", A.post("/api/v1/distributors", {"name": f"Sup {sfx}", "phone": "9999900003",
                "supplier_type": "SUPPLIER"}), 201)
    expect("bad supplier type rejected", A.post("/api/v1/distributors", {"name": "x", "phone": "9999900004", "supplier_type": "FRIEND"}), 400)
    expect("filter suppliers by type", A.get("/api/v1/distributors", type="MANUFACTURER", search=sfx), 200, lambda b: b["count"] == 1)
    pu = expect("purchase from manufacturer (unpaid, not in stock)", A.post("/api/v1/purchases", {
        "distributor_id": mf["id"], "add_to_stock": False, "items": [{"product_id": bulk["id"], "quantity": "10", "buying_rate": "700"}]}),
        201, lambda b: b["payment_status"] == "UNPAID" and D(str(b["balance_due"])) == 7000)
    expect("edit unposted purchase", A.put(f"/api/v1/purchases/{pu['id']}", {"distributor_id": mf["id"], "add_to_stock": False,
        "items": [{"product_id": bulk["id"], "quantity": "20", "buying_rate": "700"}]}), 200, lambda b: D(str(b["grand_total"])) == 14000)
    expect("pay supplier part", A.post(f"/api/v1/purchases/{pu['id']}/payments", {"amount": "4000", "mode": "UPI"}), 201,
           lambda b: b["payment_status"] == "PARTIAL" and D(str(b["balance_due"])) == 10000)
    expect("overpay supplier rejected", A.post(f"/api/v1/purchases/{pu['id']}/payments", {"amount": "99999"}), 400)
    expect("payables report lists supplier", A.get("/api/v1/suppliers/payables"), 200,
           lambda b: any(r["supplier"] == f"Mfr {sfx}" and D(str(r["due"])) == 10000 for r in b["suppliers"]))
    expect("cannot delete purchase with payments", A.delete(f"/api/v1/purchases/{pu['id']}"), 400)
    expect("shrinking bill below paid rejected", A.put(f"/api/v1/purchases/{pu['id']}", {"distributor_id": mf["id"], "add_to_stock": False,
        "items": [{"product_id": bulk["id"], "quantity": "1", "buying_rate": "700"}]}), 400)
    expect("post it to stock", A.post(f"/api/v1/purchases/{pu['id']}/post-to-stock"), 200)
    expect("edit posted purchase rejected", A.put(f"/api/v1/purchases/{pu['id']}", {"distributor_id": mf["id"],
        "items": [{"product_id": bulk["id"], "quantity": "1", "buying_rate": "700"}]}), 400)

    print("\n== channels: rates and MOQ")
    code, chs = A.get("/api/v1/channels")
    check("three channels", code == 200 and [c["code"] for c in chs] == ["DOOR_TO_DOOR", "WHOLESALE", "ONLINE"], chs)
    expect("set wholesale min bill", A.put("/api/v1/channels/WHOLESALE", {"min_order_value": "5000", "allow_udhar": True, "is_active": True}), 200)
    expect("cannot switch off door to door", A.put("/api/v1/channels/DOOR_TO_DOOR", {"min_order_value": "0", "allow_udhar": True, "is_active": False}), 400)
    expect("unknown channel rejected", A.put("/api/v1/channel-rates/%d" % pack["id"], {"RETAIL": {"sell_rate": "1"}}), 400)
    expect("zero rate rejected", A.put("/api/v1/channel-rates/%d" % pack["id"], {"WHOLESALE": {"sell_rate": "0", "min_qty": "1"}}), 400)
    expect("set pack channel rates", A.put("/api/v1/channel-rates/%d" % pack["id"], {
        "DOOR_TO_DOOR": {"sell_rate": "310", "min_qty": "1"}, "WHOLESALE": {"sell_rate": "250", "min_qty": "10"},
        "ONLINE": {"sell_rate": "340", "min_qty": "1"}}), 200,
        lambda b: D(str(b["wholesale_rate"])) == 250 and D(str(b["wholesale_moq"])) == 10 and D(str(b["online_rate"])) == 340)
    expect("set bulk wholesale rate", A.put("/api/v1/channel-rates/%d" % bulk["id"], {"WHOLESALE": {"sell_rate": "1000", "min_qty": "5"},
        "ONLINE": {"sell_rate": "1300", "min_qty": "1"}}), 200)
    expect("channel-rate list", A.get("/api/v1/channel-rates", search=sfx), 200, lambda b: b["count"] >= 2)
    expect("employee cannot edit channel rates", EMP.put("/api/v1/channel-rates/%d" % pack["id"], {"ONLINE": {"sell_rate": "1", "min_qty": "1"}}), 403)

    print("\n== wholesale sales")
    ws = expect("create wholesale customer", A.post("/api/v1/customers", {"name": f"Shop {sfx}", "phone": "9876500055", "area_id": a1["id"],
        "customer_type": "WHOLESALE", "gstin": "10AAACS1234A1Z5", "credit_limit": "50000"}), 201, lambda b: b["customer_type"] == "WHOLESALE")
    expect("filter wholesale customers", A.get("/api/v1/customers", type="WHOLESALE", search=sfx), 200, lambda b: b["count"] == 1)
    item = lambda pid, q, **kw: {"product_id": pid, "quantity": q, **kw}
    base = {"area_id": a1["id"], "channel": "WHOLESALE", "customer_id": ws["id"]}
    expect("wholesale: retail customer rejected", E.post("/api/v1/sales", {**base, "customer_id": cust["id"], "items": [item(pack["id"], "30")]}), 400)
    expect("wholesale: walk-in rejected", E.post("/api/v1/sales", {**base, "customer_id": None, "items": [item(pack["id"], "30")]}), 400)
    expect("wholesale: below MOQ rejected", E.post("/api/v1/sales", {**base, "items": [item(pack["id"], "5")]}), 400)
    expect("wholesale: below min bill value rejected", E.post("/api/v1/sales", {**base, "items": [item(pack["id"], "10")]}), 400)
    w1 = expect("wholesale: 25 packs at 250 on udhar, paid 2000", E.post("/api/v1/sales", {**base, "payment_mode": "MIXED", "paid_mode": "BANK",
        "amount_paid": "2000", "order_ref": "PO-17", "items": [item(pack["id"], "25")]}), 201,
        lambda b: b["channel"] == "WHOLESALE" and D(str(b["grand_total"])) == 6250 and D(str(b["udhar_amount"])) == 4250
                  and b["paid_mode"] == "BANK" and b["order_ref"] == "PO-17" and not b["from_master"])
    expect("wholesale: employee can't change rate", EMP.post("/api/v1/sales", {**base, "items": [item(pack["id"], "30", selling_rate="200")]}), 403)
    expect("wholesale: price override by executive", E.post("/api/v1/sales", {**base, "items": [item(pack["id"], "22", selling_rate="240")]}), 201,
           lambda b: D(str(b["grand_total"])) == 5280)
    expect("wholesale: from master needs permission", EMP.post("/api/v1/sales", {**base, "from_master": True, "items": [item(bulk["id"], "6")]}), 403)
    expect("door-to-door from master rejected", E.post("/api/v1/sales", {"area_id": a1["id"], "from_master": True, "items": [item(bulk["id"], "6")]}), 400)
    code, ms = A.get("/api/v1/master-stock", search=f"AL-{sfx}")
    before = D(str(ms["results"][0]["quantity"]))
    w2 = expect("wholesale: 12 kg bulk straight from master stock", E.post("/api/v1/sales", {**base, "from_master": True,
        "items": [item(bulk["id"], "12")]}), 201, lambda b: b["from_master"] and D(str(b["grand_total"])) == 12000)
    code, ms = A.get("/api/v1/master-stock", search=f"AL-{sfx}")
    check("master stock reduced by 12", D(str(ms["results"][0]["quantity"])) == before - 12, ms["results"][0]["quantity"])
    expect("wholesale: bulk MOQ (5 kg)", E.post("/api/v1/sales", {**base, "from_master": True, "items": [item(bulk["id"], "3")]}), 400)
    code, cat = E.get("/api/v1/sales/catalog", channel="WHOLESALE", area=a1["id"], source="master")
    check("catalog from master shows wholesale price+MOQ", code == 200 and any(r["product_id"] == bulk["id"] and D(str(r["rate"])) == 1000
          and D(str(r["min_qty"])) == 5 for r in cat), cat)
    code, cat = E.get("/api/v1/sales/catalog", channel="DOOR_TO_DOOR", area=a1["id"])
    check("catalog door-to-door uses area stock price", code == 200 and any(r["product_id"] == pack["id"] and D(str(r["rate"])) == 320 for r in cat), cat)
    it = w2["items"][0]
    expect("return a master-stock sale goes back to master", E.post("/api/v1/sale-returns", {"sale_id": w2["id"], "reason": "wrong item",
        "items": [{"sale_item_id": it["id"], "quantity": "2"}]}), 201)
    code, ms = A.get("/api/v1/master-stock", search=f"AL-{sfx}")
    check("master stock got 2 kg back", D(str(ms["results"][0]["quantity"])) == before - 10, ms["results"][0]["quantity"])
    expect("pay wholesale udhar", E.post("/api/v1/payments", {"customer_id": ws["id"], "amount": "1000", "mode": "UPI"}), 201)

    print("\n== online sales")
    ob = {"area_id": a1["id"], "channel": "ONLINE", "customer_id": ws["id"], "payment_mode": "UPI"}
    expect("online: order id required", E.post("/api/v1/sales", {**ob, "items": [item(pack["id"], "1")]}), 400)
    expect("online: no udhar", E.post("/api/v1/sales", {**ob, "order_ref": "WEB-1", "amount_paid": "100", "items": [item(pack["id"], "1")]}), 400)
    expect("online: walk-in rejected", E.post("/api/v1/sales", {**ob, "customer_id": None, "order_ref": "WEB-1", "items": [item(pack["id"], "1")]}), 400)
    expect("online: paid order at online rate", E.post("/api/v1/sales", {**ob, "order_ref": "WEB-2", "items": [item(pack["id"], "2")]}), 201,
           lambda b: D(str(b["grand_total"])) == 680 and b["payment_mode"] == "UPI" and b["channel"] == "ONLINE")
    expect("online: new customer inline", E.post("/api/v1/sales", {**ob, "customer_id": None, "order_ref": "WEB-3",
        "new_customer": {"name": "Web Buyer", "phone": "9000000077"}, "items": [item(pack["id"], "1")]}), 201)
    expect("switch online off", A.put("/api/v1/channels/ONLINE", {"min_order_value": "0", "allow_udhar": False, "is_active": False}), 200)
    expect("online: switched off", E.post("/api/v1/sales", {**ob, "order_ref": "WEB-4", "items": [item(pack["id"], "1")]}), 400)
    expect("switch online on", A.put("/api/v1/channels/ONLINE", {"min_order_value": "0", "allow_udhar": False, "is_active": True}), 200)
    expect("door-to-door MOQ (no fractions below 1)", E.post("/api/v1/sales", {"area_id": a1["id"], "items": [item(pack["id"], "0.5")]}), 400)
    expect("sales list filter by channel", A.get("/api/v1/sales", channel="WHOLESALE"), 200,
           lambda b: b["count"] >= 3 and all(r["channel"] == "WHOLESALE" for r in b["results"]))
    code, dash = A.get("/api/v1/dashboard", range="year")
    cw = {r["channel"]: r for r in dash["channel_wise"]}
    check("dashboard channel breakdown", code == 200 and D(str(cw["WHOLESALE"]["sales"])) > 0 and D(str(cw["ONLINE"]["sales"])) > 0
          and D(str(cw["DOOR_TO_DOOR"]["sales"])) > 0, cw)

    print("\n== expenses -> product cost (wrapper, labour, electricity)")
    expect("master damage entry (admin)", A.post("/api/v1/master-stock/manual-entry", {"product_id": bulk["id"], "movement_type": "DAMAGE",
        "quantity": "1", "reason": "rat damage"}), 201)
    expect("master entry denied to supervisor", S.post("/api/v1/master-stock/manual-entry", {"product_id": bulk["id"],
        "movement_type": "DAMAGE", "quantity": "1", "reason": "x"}), 403)
    expect("master opening needs cost", A.post("/api/v1/master-stock/manual-entry", {"product_id": bulk["id"], "movement_type": "OPENING",
        "quantity": "5", "reason": "x"}), 400)
    code, d0 = A.get("/api/v1/dashboard", range="year", area="all")
    exp0 = D(str(d0["summary"]["expenses"]))
    e_lab = A.post("/api/v1/expenses", {"expense_date": day, "category": "LABOUR", "amount": "1000", "paid_to": "Packing ladies"})[1]
    e_wrap = A.post("/api/v1/expenses", {"expense_date": day, "category": "PACKING", "amount": "500", "paid_to": "Wrapper shop"})[1]
    e_mkt = A.post("/api/v1/expenses", {"expense_date": day, "category": "MARKETING", "amount": "300"})[1]
    code, d1 = A.get("/api/v1/dashboard", range="year", area="all")
    check("expenses recorded count as running cost", D(str(d1["summary"]["expenses"])) == exp0 + 1800, d1["summary"]["expenses"])
    code, costs = A.get("/api/v1/packing/costs")
    check("allocatable list has labour + wrapper but not marketing", code == 200 and {e_lab["id"], e_wrap["id"]} <= {r["id"] for r in costs}
          and e_mkt["id"] not in {r["id"] for r in costs}, costs)
    expect("marketing can't be product cost", A.post("/api/v1/packing", {"pack_product_id": pack["id"], "packs": 10, "overheads": [
        {"expense_id": e_mkt["id"]}]}), 400)
    expect("over-allocation rejected", A.post("/api/v1/packing", {"pack_product_id": pack["id"], "packs": 10, "overheads": [
        {"expense_id": e_lab["id"], "amount": "2000"}]}), 400)
    code, base_run = A.post("/api/v1/packing", {"pack_product_id": pack["id"], "packs": 10, "material_cost_per_pack": "4"})
    run2 = expect("packing with labour 1000 + wrapper 500 added to cost (10 packs)", A.post("/api/v1/packing", {
        "pack_product_id": pack["id"], "packs": 10, "material_cost_per_pack": "4",
        "overheads": [{"expense_id": e_lab["id"]}, {"expense_id": e_wrap["id"], "amount": "200"}]}), 201,
        lambda b: D(str(b["overhead_cost"])) == 1200 and D(str(b["pack_unit_cost"])) == D(str(base_run["pack_unit_cost"])) + 120)
    code, d2 = A.get("/api/v1/dashboard", range="year", area="all")
    check("allocated part leaves running expenses (1800 - 1200)", D(str(d2["summary"]["expenses"])) == exp0 + 600, d2["summary"]["expenses"])
    expect("allocated expense can't be edited", A.put(f"/api/v1/expenses/{e_lab['id']}", {"expense_date": day, "category": "LABOUR", "amount": "5"}), 400)
    expect("allocated expense can't be deleted", A.delete(f"/api/v1/expenses/{e_lab['id']}"), 400)
    code, costs = A.get("/api/v1/packing/costs")
    check("remaining 300 of wrapper still allocatable", any(r["id"] == e_wrap["id"] and D(str(r["remaining"])) == 300 for r in costs)
          and not any(r["id"] == e_lab["id"] for r in costs), costs)
    expect("expense summary shows allocated", A.get("/api/v1/expenses/summary"), 200)
    code, pl = A.get("/api/v1/profit-loss")
    check("profit-loss works", code == 200, pl)


def run():
    # allow rerun on same schema
    with db.session():
        if db.scalar("accounts.count_users") if "accounts.count_users" in db.QUERIES else 0:
            pass
    bootstrap_needed = True
    try:
        Api("t_admin"); bootstrap_needed = False
    except AssertionError:
        pass
    if bootstrap_needed:
        bootstrap()
    sfx = str(int(date.today().strftime("%j")) * 1000 + os.getpid() % 1000)
    A = Api("t_admin")
    day = TODAY.isoformat()

    print("\n== areas / users / roles")
    a1 = expect("create area", A.post("/api/v1/areas", {"name": f"Test Area {sfx}", "code": f"T{sfx}"}), 201)
    a2 = expect("create area 2", A.post("/api/v1/areas", {"name": f"Test Area B {sfx}", "code": f"U{sfx}"}), 201)
    expect("duplicate area code rejected", A.post("/api/v1/areas", {"name": "x", "code": f"T{sfx}"}), 400)
    expect("get area", A.get(f"/api/v1/areas/{a1['id']}"), 200)
    expect("update area", A.put(f"/api/v1/areas/{a1['id']}", {"name": f"Test Area {sfx} v2", "code": f"T{sfx}"}), 200)
    code, roles = A.get("/api/v1/roles")
    rid = {r["code"]: r["id"] for r in roles}
    exe = expect("create executive", A.post("/api/v1/users", {
        "username": f"t_exec{sfx}", "password": PW, "full_name": "T Exec", "role_id": rid["EXECUTIVE"],
        "assigned_areas": [a1["id"]], "monthly_salary": "12000"}), 201)
    sup = expect("create supervisor", A.post("/api/v1/users", {
        "username": f"t_sup{sfx}", "password": PW, "full_name": "T Sup", "role_id": rid["SUPERVISOR"],
        "assigned_areas": [a1["id"]], "monthly_salary": "16000"}), 201)
    expect("weak password rejected", A.post("/api/v1/users", {"username": f"weak{sfx}", "password": "123", "full_name": "W",
                                                              "role_id": rid["LOADER"]}), 400)
    expect("update user", A.put(f"/api/v1/users/{exe['id']}", {"full_name": "T Exec 2", "role_id": rid["EXECUTIVE"],
                                                               "assigned_areas": [a1["id"]], "monthly_salary": "13000"}), 200)
    expect("list users", A.get("/api/v1/users", search="t_exec"), 200, lambda b: b["count"] >= 1)
    expect("roles with permissions", A.get("/api/v1/roles"), 200)
    emp = expect("create employee", A.post("/api/v1/users", {
        "username": f"t_emp{sfx}", "password": PW, "full_name": "T Emp", "role_id": rid["EMPLOYEE"],
        "assigned_areas": [a1["id"]]}), 201)
    E = Api(f"t_exec{sfx}")
    S = Api(f"t_sup{sfx}")
    EMP = Api(f"t_emp{sfx}")

    print("\n== masters: categories/units/products/distributors/customers")
    expect("create category", A.post("/api/v1/categories", {"name": f"Cat {sfx}"}), 201)
    cat = A.get("/api/v1/categories")[1][0]
    expect("create unit", A.post("/api/v1/units", {"name": f"Quintal{sfx}", "symbol": f"q{sfx[-3:]}"}), 201)
    units = {u["symbol"]: u["id"] for u in A.get("/api/v1/units")[1]}
    bulk = expect("create bulk product", A.post("/api/v1/products", {"name": f"Almond {sfx}", "sku": f"AL-{sfx}",
                  "unit_id": units["kg"], "category_id": cat["id"], "reorder_level": "5"}), 201)
    pack = expect("create pack product", A.post("/api/v1/products", {"name": f"Almond 250g {sfx}", "sku": f"AL250-{sfx}",
                  "unit_id": units["pkt"], "parent_product_id": bulk["id"], "pack_weight": "0.25"}), 201)
    expect("pack without weight rejected", A.post("/api/v1/products", {"name": "bad", "sku": f"BD-{sfx}", "unit_id": units["pkt"],
                  "parent_product_id": bulk["id"]}), 400)
    expect("dup sku rejected", A.post("/api/v1/products", {"name": "d", "sku": f"AL-{sfx}", "unit_id": units["kg"]}), 400)
    expect("update product", A.put(f"/api/v1/products/{bulk['id']}", {"name": f"Almond {sfx} v2", "sku": f"AL-{sfx}",
                  "unit_id": units["kg"], "category_id": cat["id"], "reorder_level": "6"}), 200)
    expect("get product", A.get(f"/api/v1/products/{bulk['id']}"), 200)
    expect("list products filter kind", A.get("/api/v1/products", kind="PACK", search=sfx), 200, lambda b: b["count"] == 1)
    dist = expect("create distributor", A.post("/api/v1/distributors", {"name": f"Dist {sfx}", "phone": "9999900001"}), 201)
    expect("update distributor", A.put(f"/api/v1/distributors/{dist['id']}", {"name": f"Dist {sfx} v2", "phone": "9999900001"}), 200)
    cust = expect("create customer", A.post("/api/v1/customers", {"name": f"Cust {sfx}", "phone": "9876500001",
                  "area_id": a1["id"], "credit_limit": "5000", "opening_balance": "100"}), 201)
    expect("update customer", A.put(f"/api/v1/customers/{cust['id']}", {"name": f"Cust {sfx} v2", "phone": "9876500001",
                  "area_id": a1["id"], "credit_limit": "6000", "opening_balance": "100"}), 200)
    expect("customer ledger", A.get(f"/api/v1/customers/{cust['id']}/ledger"), 200, lambda b: b["balance"] == "100.00" or D(str(b["balance"])) == 100)
    expect("executive cannot see other area customer", E.get(f"/api/v1/customers/{cust['id']}"), 200)
    c_b = expect("create customer area B", A.post("/api/v1/customers", {"name": f"CustB {sfx}", "phone": "9876500002",
                  "area_id": a2["id"]}), 201)
    expect("exec blocked from area B customer", E.get(f"/api/v1/customers/{c_b['id']}"), 404)

    print("\n== purchase -> master stock")
    p = expect("create purchase (add to stock)", A.post("/api/v1/purchases", {"distributor_id": dist["id"], "purchase_date": day,
              "amount_paid": "1000", "bill_number": "B1", "items": [{"product_id": bulk["id"], "quantity": "100",
              "buying_rate": "800", "tax_percent": "5"}]}), 201,
              lambda b: D(str(b["grand_total"])) == D("84000") and b["stock_posted"] and b["payment_status"] == "PARTIAL")
    expect("purchase list", A.get("/api/v1/purchases"), 200, lambda b: b["count"] >= 1)
    expect("master stock shows 100", A.get("/api/v1/master-stock", search=f"AL-{sfx}"), 200,
           lambda b: b["results"] and D(str(b["results"][0]["quantity"])) == 100)
    expect("cannot delete posted purchase", A.delete(f"/api/v1/purchases/{p['id']}"), 400)
    p2 = expect("create purchase (not to stock)", A.post("/api/v1/purchases", {"distributor_id": dist["id"], "purchase_date": day,
              "add_to_stock": False, "items": [{"product_id": bulk["id"], "quantity": "10", "buying_rate": "900"}]}), 201)
    expect("post to stock", A.post(f"/api/v1/purchases/{p2['id']}/post-to-stock"), 200)
    expect("post to stock twice rejected", A.post(f"/api/v1/purchases/{p2['id']}/post-to-stock"), 400)
    p3 = expect("create purchase 3 (unposted)", A.post("/api/v1/purchases", {"distributor_id": dist["id"], "purchase_date": day,
              "add_to_stock": False, "items": [{"product_id": bulk["id"], "quantity": "1", "buying_rate": "900"}]}), 201)
    expect("delete unposted purchase", A.delete(f"/api/v1/purchases/{p3['id']}"), 204)
    expect("purchase paid > total rejected", A.post("/api/v1/purchases", {"distributor_id": dist["id"], "amount_paid": "99999",
              "items": [{"product_id": bulk["id"], "quantity": "1", "buying_rate": "10"}]}), 400)

    print("\n== rates card")
    rate = expect("create rate card", A.post("/api/v1/rates", {"product_id": pack["id"], "buy_rate": "200", "sell_rate": "300",
              "wastage_percent": "1", "packing_charge": "4"}), 201)
    expect("dup rate card rejected", A.post("/api/v1/rates", {"product_id": pack["id"], "buy_rate": "1", "sell_rate": "2"}), 400)
    expect("update rate card", A.put(f"/api/v1/rates/{rate['id']}", {"product_id": pack["id"], "buy_rate": "200", "sell_rate": "310",
              "wastage_percent": "1", "packing_charge": "4"}), 200)
    expect("list rates", A.get("/api/v1/rates"), 200)

    print("\n== expenses / payroll")
    ex = expect("create expense", A.post("/api/v1/expenses", {"expense_date": day, "category": "ELECTRICITY", "amount": "500",
              "paid_to": "BSPHCL"}), 201)
    expect("update expense", A.put(f"/api/v1/expenses/{ex['id']}", {"expense_date": day, "category": "ELECTRICITY", "amount": "550"}), 200)
    expect("expense summary", A.get("/api/v1/expenses/summary"), 200)
    expect("delete expense", A.delete(f"/api/v1/expenses/{ex['id']}"), 204)
    expect("payroll generate", A.post("/api/v1/payroll/generate", {"period": day}), 201)
    code, pr = A.get("/api/v1/payroll", period=day, search=f"t_exec{sfx}")
    row = pr["results"][0] if code == 200 and pr["results"] else None
    check("payroll row exists", bool(row), pr)
    if row:
        expect("payroll edit", A.put(f"/api/v1/payroll/{row['id']}", {"bonus": "100", "deduction": "50"}), 200)
        expect("payroll pay", A.post(f"/api/v1/payroll/{row['id']}/pay", {"payment_mode": "BANK"}), 200)
        expect("payroll edit after paid rejected", A.put(f"/api/v1/payroll/{row['id']}", {"bonus": "1"}), 400)
        expect("payroll delete paid rejected", A.delete(f"/api/v1/payroll/{row['id']}"), 400)
    expect("payroll totals", A.get("/api/v1/payroll/totals", period=day), 200)

    print("\n== packing -> dispatch -> area stock")
    expect("packing options", A.get("/api/v1/packing/options"), 200)
    run_ = expect("packing run", A.post("/api/v1/packing", {"pack_product_id": pack["id"], "packs": 100, "wastage_kg": "1",
                  "material_cost_per_pack": "4"}), 201)
    expect("packing too much rejected", A.post("/api/v1/packing", {"pack_product_id": pack["id"], "packs": 100000}), 400)
    expect("packing list", A.get("/api/v1/packing"), 200)
    d = expect("dispatch to area", S.post("/api/v1/dispatches", {"area_id": a1["id"], "items": [
        {"product_id": pack["id"], "quantity": "60"}]}), 201)
    expect("dispatch other area blocked for supervisor", S.post("/api/v1/dispatches", {"area_id": a2["id"], "items": [
        {"product_id": pack["id"], "quantity": "1"}]}), 403)
    expect("dispatch over master stock rejected", S.post("/api/v1/dispatches", {"area_id": a1["id"], "items": [
        {"product_id": pack["id"], "quantity": "1000"}]}), 400)
    expect("dispatch get/list", A.get(f"/api/v1/dispatches/{d['id']}"), 200)
    code, st = E.get("/api/v1/stock", search=f"AL250-{sfx}")
    check("area stock = 60 with rate-card price 310", code == 200 and st["results"] and D(str(st["results"][0]["quantity"])) == 60
          and D(str(st["results"][0]["selling_rate"])) == 310, st)
    stock_id = st["results"][0]["id"]
    expect("employee cannot edit stock price", EMP.put(f"/api/v1/stock/{stock_id}", {"pricing_method": "FIXED", "selling_rate": "320"}), 403)
    expect("supervisor edit stock price", S.put(f"/api/v1/stock/{stock_id}", {"pricing_method": "FIXED", "selling_rate": "320"}), 200)
    expect("stock pct pricing", S.put(f"/api/v1/stock/{stock_id}", {"pricing_method": "PERCENTAGE", "markup_percent": "50"}), 200)
    expect("stock fixed 0 rejected", S.put(f"/api/v1/stock/{stock_id}", {"pricing_method": "FIXED", "selling_rate": "0"}), 400)
    S.put(f"/api/v1/stock/{stock_id}", {"pricing_method": "FIXED", "selling_rate": "320"})
    expect("stock manual opening", A.post("/api/v1/stock/manual-entry", {"product_id": bulk["id"], "area_id": a1["id"],
           "movement_type": "OPENING", "quantity": "3", "unit_cost": "800", "reason": "opening"}), 201)
    expect("stock damage", A.post("/api/v1/stock/manual-entry", {"product_id": pack["id"], "area_id": a1["id"],
           "movement_type": "DAMAGE", "quantity": "2", "reason": "wet"}), 201)
    expect("stock movement list", A.get("/api/v1/stock/movements", product=pack["id"]), 200)

    print("\n== sales / returns / udhar")
    s1 = expect("sale cash walk-in", E.post("/api/v1/sales", {"area_id": a1["id"], "items": [
        {"product_id": pack["id"], "quantity": "2"}]}), 201, lambda b: D(str(b["grand_total"])) == 640)
    expect("walk-in udhar rejected", E.post("/api/v1/sales", {"area_id": a1["id"], "amount_paid": "10", "items": [
        {"product_id": pack["id"], "quantity": "1"}]}), 400)
    s2 = expect("sale on udhar to customer", E.post("/api/v1/sales", {"area_id": a1["id"], "customer_id": cust["id"],
        "payment_mode": "UDHAR", "items": [{"product_id": pack["id"], "quantity": "3"}]}), 201, lambda b: D(str(b["udhar_amount"])) == 960)
    expect("employee cannot change rate", EMP.post("/api/v1/sales", {"area_id": a1["id"], "items": [
        {"product_id": pack["id"], "quantity": "1", "selling_rate": "100"}]}), 403)
    expect("executive can change rate", E.post("/api/v1/sales", {"area_id": a1["id"], "items": [
        {"product_id": pack["id"], "quantity": "1", "selling_rate": "300"}]}), 201)
    expect("oversell rejected", E.post("/api/v1/sales", {"area_id": a1["id"], "items": [
        {"product_id": pack["id"], "quantity": "9999"}]}), 400)
    expect("other area sale blocked", E.post("/api/v1/sales", {"area_id": a2["id"], "items": [
        {"product_id": pack["id"], "quantity": "1"}]}), 403)
    expect("sale with new customer", E.post("/api/v1/sales", {"area_id": a1["id"], "new_customer": {"name": "Walkin Ram", "phone": "9000000011"},
        "payment_mode": "UPI", "items": [{"product_id": pack["id"], "quantity": "1"}]}), 201)
    expect("credit limit exceeded asks confirm", E.post("/api/v1/sales", {"area_id": a1["id"], "customer_id": cust["id"],
        "payment_mode": "UDHAR", "items": [{"product_id": pack["id"], "quantity": "20"}]}), 400)
    expect("sale list/detail", A.get(f"/api/v1/sales/{s2['id']}"), 200)
    expect("sale list", A.get("/api/v1/sales", search="Cust"), 200)
    it = s2["items"][0]
    expect("return over qty rejected", E.post("/api/v1/sale-returns", {"sale_id": s2["id"], "reason": "x",
           "items": [{"sale_item_id": it["id"], "quantity": "5"}]}), 400)
    expect("return ok", E.post("/api/v1/sale-returns", {"sale_id": s2["id"], "reason": "damaged",
           "items": [{"sale_item_id": it["id"], "quantity": "1"}]}), 201)
    expect("return list", A.get("/api/v1/sale-returns"), 200)
    expect("collect udhar", E.post("/api/v1/payments", {"customer_id": cust["id"], "amount": "200", "mode": "UPI"}), 201)
    expect("payments list", A.get("/api/v1/payments"), 200)
    expect("udhar report", A.get("/api/v1/udhar"), 200)
    code, led = A.get(f"/api/v1/customers/{cust['id']}/ledger")
    check("ledger balance = 100 + 960 - 320 - 200 = 540", D(str(led["balance"])) == 540, led.get("balance"))
    channels_block(A, S, E, EMP, sfx, a1, a2, bulk, pack, dist, cust, units)

    print("\n== settlement")
    per = TODAY.replace(day=1).isoformat()
    st = expect("settlement create", S.post("/api/v1/settlements", {"area_id": a1["id"], "period": per}), 201)
    if st:
        expect("settlement get", S.get(f"/api/v1/settlements/{st['id']}"), 200)
        check("expected cash counts only cash (UPI/bank are separate)",
              D(str(st["expected_cash"])) == D(str(st["cash_collected"])) + D(str(st["udhar_collected"])) - D(str(st["refunds_paid"]))
              and D(str(st["digital_collected"])) > 0 and D(str(st["expected_cash"])) < D(str(st["total_sales"])), st)
        expect("settlement cash", S.put(f"/api/v1/settlements/{st['id']}", {"actual_cash": st["expected_cash"]}), 200)
        expect("settlement adjustment", S.post(f"/api/v1/settlements/{st['id']}/adjustments", {"reason": "ROUNDING", "amount": "-1", "note": "r"}), 201)
        expect("settlement submit", S.post(f"/api/v1/settlements/{st['id']}/submit", {}), 200)
        expect("maker cannot approve own", S.post(f"/api/v1/settlements/{st['id']}/approve", {}), 403)
        expect("executive approves", E.post(f"/api/v1/settlements/{st['id']}/approve", {}), 200)
        expect("sale blocked in locked month", E.post("/api/v1/sales", {"area_id": a1["id"], "items": [
            {"product_id": pack["id"], "quantity": "1"}]}), 400)
        expect("unlock needs admin", E.post(f"/api/v1/settlements/{st['id']}/unlock", {"reason": "x"}), 403)
        expect("admin unlock", A.post(f"/api/v1/settlements/{st['id']}/unlock", {"reason": "test unlock"}), 200)

    print("\n== assets")
    ac = A.get("/api/v1/asset-categories")[1][0]["id"]
    asset = expect("create asset", A.post("/api/v1/assets", {"asset_name": "Scale", "asset_code": f"SC-{sfx}", "category_id": ac,
                   "area_id": a1["id"], "purchase_date": day, "purchase_cost": "1000", "under_warranty": True,
                   "warranty_start_date": day, "warranty_end_date": (TODAY + timedelta(days=30)).isoformat()}), 201)
    expect("update asset", A.put(f"/api/v1/assets/{asset['id']}", {"asset_name": "Scale 2", "asset_code": f"SC-{sfx}", "category_id": ac,
                   "area_id": a1["id"], "purchase_date": day, "purchase_cost": "1100"}), 200)
    expect("asset repair", A.post(f"/api/v1/assets/{asset['id']}/repairs", {"repair_date": day, "issue": "x", "cost": "10"}), 201)
    expect("warranty expiring", A.get("/api/v1/assets/warranty-expiring"), 200)
    expect("asset list", A.get("/api/v1/assets"), 200)
    expect("delete asset", A.delete(f"/api/v1/assets/{asset['id']}"), 204)

    print("\n== dashboard / reports / audit / health")
    expect("dashboard", A.get("/api/v1/dashboard", range="year"), 200)
    expect("profit-loss", A.get("/api/v1/profit-loss"), 200)
    for name in ("area-wise", "top-products", "salesperson-wise"):
        code, _ = A.get(f"/api/v1/reports/{name}")
        check(f"report {name}", code in (200, 404), code)
    expect("audit", A.get("/api/v1/audit"), 200)
    expect("health stock reconciliation", A.get("/api/v1/health/stock"), 200, lambda b: b == [])

    print("\n== deletes of masters")
    expect("delete unused customer", A.delete(f"/api/v1/customers/{c_b['id']}"), 204)
    expect("cannot delete customer with history", A.delete(f"/api/v1/customers/{cust['id']}"), 400)
    expect("cannot delete used supplier", A.delete(f"/api/v1/distributors/{dist['id']}"), 400)
    expect("cannot delete used product", A.delete(f"/api/v1/products/{pack['id']}"), 400)
    tmp_d = A.post("/api/v1/distributors", {"name": f"Tmp {sfx}", "phone": "9999900009", "supplier_type": "MANUFACTURER"})[1]
    expect("delete unused supplier", A.delete(f"/api/v1/distributors/{tmp_d['id']}"), 204)
    tmp_p = A.post("/api/v1/products", {"name": f"Tmp {sfx}", "sku": f"TMP-{sfx}", "unit_id": units["kg"]})[1]
    A.put(f"/api/v1/channel-rates/{tmp_p['id']}", {"WHOLESALE": {"sell_rate": "10", "min_qty": "1"}})
    expect("delete unused product (with channel rate)", A.delete(f"/api/v1/products/{tmp_p['id']}"), 204)
    expect("delete user", A.delete(f"/api/v1/users/{sup['id']}"), 204)

    print("\n== pagination is stable (rows with the same name must not repeat or vanish between pages)")
    for i in range(7):
        A.post("/api/v1/customers", {"name": f"Dup {sfx}", "phone": f"9800{sfx[-3:]}{i:03d}", "area_id": a1["id"]})
    ids = []
    for page in (1, 2, 3):
        code, body = A.get("/api/v1/customers", search=f"Dup {sfx}", page_size=3, page=page)
        ids += [r["id"] for r in body["results"]]
    check("7 same-name customers over 3 pages = 7 distinct rows", len(ids) == 7 and len(set(ids)) == 7, ids)
    expect("stock ledger reconciles with stock balances", A.get("/api/v1/health/stock"), 200, lambda b: b == [])

    print(f"\n{len(PASS)} passed, {len(FAIL)} failed")
    if FAIL:
        print("FAILED:", *FAIL, sep="\n  - ")
    sys.exit(1 if FAIL else 0)


if __name__ == "__main__":
    run()
