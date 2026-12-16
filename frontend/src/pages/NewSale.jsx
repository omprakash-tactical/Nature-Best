import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Alert, App, Button, Card, Col, DatePicker, Descriptions, Form, Input, InputNumber, Radio, Row, Space, Table, Tag } from "antd";
import { DeleteOutlined, PlusOutlined, PrinterOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api, { errorText } from "../api";
import { useAuth } from "../auth";
import { AreaSelect, CustomerSelect, PageHead, RemoteSelect } from "../components/common";
import { iso, money, qty } from "../utils";

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

export default function NewSale() {
  const { can, areas, areaParam } = useAuth();
  const { modal, message } = App.useApp();
  const nav = useNavigate();
  const [form] = Form.useForm();
  const [stockInfo, setStockInfo] = useState({}); // product_id → {quantity, selling_rate}
  const [customer, setCustomer] = useState(null);
  const [busy, setBusy] = useState(false);
  const [addingNew, setAddingNew] = useState(false);   // typing a brand-new customer instead of picking one
  const [last, setLast] = useState(null);
  const canChangeRate = can("sales", "edit");

  const areaId = Form.useWatch("area_id", form);
  const items = Form.useWatch("items", form) || [];
  const mode = Form.useWatch("payment_mode", form);
  const paidInput = Form.useWatch("amount_paid", form);

  const lines = items.map((it) => {
    const info = stockInfo[it?.product_id] || {};
    const rate = it?.selling_rate ?? +info.selling_rate ?? 0;
    const gross = r2((+it?.quantity || 0) * (+rate || 0));
    return { gross, disc: +it?.discount || 0, total: r2(gross - (+it?.discount || 0)), info };
  });
  const total = r2(lines.reduce((a, l) => a + l.total, 0));
  const paid = mode === "UDHAR" ? 0 : mode === "MIXED" ? +paidInput || 0 : total;
  const udhar = r2(Math.max(total - paid, 0));
  const newBalance = customer ? r2(+customer.balance + udhar) : 0;
  const overLimit = customer && +customer.credit_limit > 0 && newBalance > +customer.credit_limit;

  // default area: the one selected in the header, or the user's only area
  useEffect(() => {
    if (!form.getFieldValue("area_id")) {
      const a = areaParam.area ? +areaParam.area : areas.length === 1 ? areas[0].id : undefined;
      if (a) form.setFieldValue("area_id", a);
    }
  }, [areaParam.area, areas, form]);

  // load stock & rate for the chosen products in this area
  useEffect(() => {
    setStockInfo({});
    setCustomer(null);
    setAddingNew(false);
    form.setFieldValue("customer_id", undefined);
  }, [areaId, form]);

  const loadStock = async (productId) => {
    if (!productId || !areaId) return;
    const r = await api.get("/stock", { params: { area: areaId, product: productId } });
    const row = r.data.results[0];
    setStockInfo((s) => ({ ...s, [productId]: row ? { quantity: row.quantity, selling_rate: row.selling_rate, unit: row.unit } : { quantity: 0, selling_rate: 0 } }));
  };

  const loadCustomer = async (id) => {
    if (!id) return setCustomer(null);
    const r = await api.get(`/customers/${id}`);
    setCustomer(r.data);
  };

  const submit = async (confirmOverLimit = false) => {
    const v = await form.validateFields();
    const body = {
      sale_date: iso(v.sale_date), area_id: v.area_id, customer_id: addingNew ? null : v.customer_id || null, notes: v.notes || "",
      ...(addingNew ? { new_customer: { name: v.new_name, phone: v.new_phone, address: v.new_address || "" } } : {}),
      payment_mode: v.payment_mode, confirm_over_limit: confirmOverLimit,
      amount_paid: v.payment_mode === "MIXED" ? v.amount_paid || 0 : v.payment_mode === "UDHAR" ? 0 : null,
      items: v.items.map((it) => ({ product_id: it.product_id, quantity: it.quantity, discount: it.discount || 0,
                                    ...(canChangeRate && it.selling_rate != null ? { selling_rate: it.selling_rate } : {}) })),
    };
    setBusy(true);
    try {
      const r = await api.post("/sales", body);
      message.success(`Bill ${r.data.invoice_number} saved`);
      if (r.data.warning) message.warning(r.data.warning, 6);
      setLast(r.data);
      form.resetFields(["items", "customer_id", "amount_paid", "notes", "new_name", "new_phone", "new_address"]);
      setAddingNew(false);
      form.setFieldValue("items", [{ quantity: 1, discount: 0 }]);
      setCustomer(null);
      setStockInfo({});
    } catch (e) {
      const d = e.response?.data;
      const code = Array.isArray(d?.code) ? d.code[0] : d?.code;
      if (code === "credit_limit_exceeded") {
        modal.confirm({ title: "Udhar limit exceeded", content: Array.isArray(d.detail) ? d.detail[0] : d.detail,
                        okText: "Save anyway", okButtonProps: { danger: true }, onOk: () => submit(true) });
      } else {
        message.error(errorText(e), 6);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHead title="New sale" />
      {last && (
        <Alert type="success" showIcon closable onClose={() => setLast(null)} style={{ marginBottom: 12 }}
               message={`Saved ${last.invoice_number} — total ${money(last.grand_total)}${+last.udhar_amount ? `, udhar ${money(last.udhar_amount)}` : ""}`}
               action={<Space>
                 <Button size="small" icon={<PrinterOutlined />} onClick={() => window.open(`/sales/${last.id}/print`, "_blank")}>Print</Button>
                 <Button size="small" onClick={() => nav("/sales")}>All sales</Button>
               </Space>} />
      )}
      <Form form={form} layout="vertical" requiredMark="optional"
            initialValues={{ sale_date: dayjs(), payment_mode: "CASH", items: [{ quantity: 1, discount: 0 }] }}>
        <Card size="small">
          <Row gutter={12}>
            <Col xs={24} md={5}><Form.Item name="sale_date" label="Date" rules={[{ required: true }]}><DatePicker format="DD-MM-YYYY" style={{ width: "100%" }} disabledDate={(d) => d.isAfter(dayjs(), "day")} /></Form.Item></Col>
            <Col xs={24} md={7}>
              {areas.length === 1 ? (
                <>
                  <Form.Item name="area_id" hidden><Input /></Form.Item>
                  <Form.Item label="Area" required><Tag color="teal" style={{ fontSize: 14, padding: "4px 10px" }}>{areas[0].name} ({areas[0].code})</Tag></Form.Item>
                </>
              ) : (
                <Form.Item name="area_id" label="Area" rules={[{ required: true }]}><AreaSelect /></Form.Item>
              )}
            </Col>
            <Col xs={24} md={12}>
              {addingNew ? (
                <Form.Item required label={<>New customer <a style={{ marginLeft: 8 }} onClick={() => setAddingNew(false)}>cancel</a></>} style={{ marginBottom: 0 }}>
                  <Row gutter={8}>
                    <Col span={9}><Form.Item name="new_name" rules={[{ required: true, message: "Name" }]}><Input placeholder="Name" /></Form.Item></Col>
                    <Col span={7}><Form.Item name="new_phone" rules={[{ required: true, message: "Phone" }, { pattern: /^[0-9+\- ]{6,15}$/, message: "6–15 digits" }]}><Input placeholder="Phone" /></Form.Item></Col>
                    <Col span={8}><Form.Item name="new_address"><Input placeholder="Address (optional)" /></Form.Item></Col>
                  </Row>
                </Form.Item>
              ) : (
                <Form.Item name="customer_id" label={<>Customer (empty = walk-in) {areaId && <a style={{ marginLeft: 8 }} onClick={() => { form.setFieldValue("customer_id", undefined); setCustomer(null); setAddingNew(true); }}>+ New customer</a>}</>}>
                  <CustomerSelect areaId={areaId} disabled={!areaId} onChange={(v) => { form.setFieldValue("customer_id", v); loadCustomer(v); }} />
                </Form.Item>
              )}
            </Col>
          </Row>
          {customer && (
            <Descriptions size="small" column={{ xs: 1, md: 3 }} style={{ marginBottom: 8 }} items={[
              { label: "Current udhar", children: <b>{money(customer.balance)}</b> },
              { label: "Udhar limit", children: +customer.credit_limit ? money(customer.credit_limit) : "No limit" },
              { label: "After this bill", children: <b style={{ color: overLimit ? "#dc2626" : undefined }}>{money(newBalance)}</b> },
            ]} />
          )}
        </Card>

        <Card size="small" style={{ marginTop: 12 }} title="Items">
          <Form.List name="items">
            {(fields, { add, remove }) => (
              <>
                <Table size="small" pagination={false} rowKey="key" dataSource={fields} scroll={{ x: 820 }}
                       columns={[
                         { title: "Product", width: 300, render: (_, f) => (
                           <Form.Item name={[f.name, "product_id"]} rules={[{ required: true, message: "Select product" }]} noStyle>
                             <RemoteSelect url="/stock" params={{ area: areaId, in_stock: 1 }} valueKey="product_id" placeholder="Product in this area's stock"
                                          labelOf={(x) => `${x.product_name} · ${qty(x.quantity)} ${x.unit} left`} style={{ width: 290 }} disabled={!areaId}
                                            onChange={(v) => { form.setFieldValue(["items", f.name, "product_id"], v); form.setFieldValue(["items", f.name, "selling_rate"], undefined); loadStock(v); }} />
                           </Form.Item>
                         ) },
                         { title: "In stock", width: 90, align: "right", render: (_, f) => {
                           const i = lines[f.name]?.info;
                           return i?.quantity !== undefined ? <span style={{ color: +i.quantity < (+items[f.name]?.quantity || 0) ? "#dc2626" : undefined }}>{qty(i.quantity)}</span> : "—";
                         } },
                         { title: "Qty", width: 100, render: (_, f) => <Form.Item name={[f.name, "quantity"]} rules={[{ required: true }]} noStyle><InputNumber min={0.001} style={{ width: 95 }} /></Form.Item> },
                         { title: "Rate ₹", width: 120, render: (_, f) => (
                           <Form.Item name={[f.name, "selling_rate"]} noStyle>
                             <InputNumber min={0} style={{ width: 115 }} disabled={!canChangeRate}
                                          placeholder={lines[f.name]?.info?.selling_rate ? (+lines[f.name].info.selling_rate).toFixed(2) : "—"} />
                           </Form.Item>
                         ) },
                         { title: "Discount ₹", width: 110, render: (_, f) => <Form.Item name={[f.name, "discount"]} noStyle><InputNumber min={0} style={{ width: 105 }} /></Form.Item> },
                         { title: "Amount", align: "right", render: (_, f) => money(lines[f.name]?.total || 0) },
                         { width: 40, render: (_, f) => <Button type="text" danger icon={<DeleteOutlined />} disabled={fields.length === 1} onClick={() => remove(f.name)} /> },
                       ]} />
                <Button style={{ marginTop: 8 }} icon={<PlusOutlined />} onClick={() => add({ quantity: 1, discount: 0 })}>Add item</Button>
              </>
            )}
          </Form.List>
        </Card>

        <Row gutter={12} style={{ marginTop: 12 }}>
          <Col xs={24} md={12}>
            <Card size="small" title="Payment">
              <Form.Item name="payment_mode">
                <Radio.Group buttonStyle="solid">
                  <Radio.Button value="CASH">Cash</Radio.Button>
                  <Radio.Button value="UPI">UPI</Radio.Button>
                  <Radio.Button value="BANK">Bank</Radio.Button>
                  <Radio.Button value="MIXED" disabled={!customer && !addingNew}>Part paid</Radio.Button>
                  <Radio.Button value="UDHAR" disabled={!customer && !addingNew}>Full udhar</Radio.Button>
                </Radio.Group>
              </Form.Item>
              {!customer && !addingNew && <div className="muted" style={{ marginTop: -12, marginBottom: 8, fontSize: 12 }}>Select a customer to give udhar.</div>}
              {mode === "MIXED" && (
                <Form.Item name="amount_paid" label="Amount received now ₹" rules={[{ required: true }]}>
                  <InputNumber min={0} max={total} style={{ width: 200 }} />
                </Form.Item>
              )}
              <Form.Item name="notes" label="Notes"><Input /></Form.Item>
            </Card>
          </Col>
          <Col xs={24} md={12}>
            <Card size="small" title="Bill">
              <Descriptions column={1} size="small" bordered items={[
                { label: "Total", children: <b style={{ fontSize: 18 }}>{money(total)}</b> },
                { label: "Received", children: money(paid) },
                { label: "Udhar", children: <b style={{ color: udhar > 0 ? "#b45309" : undefined }}>{money(udhar)}</b> },
              ]} />
              {overLimit && <Alert type="warning" showIcon style={{ marginTop: 8 }} message="This bill takes the customer above their udhar limit." />}
              <Button type="primary" size="large" block style={{ marginTop: 12 }} loading={busy} onClick={() => submit(false)} disabled={!total}>
                Save bill
              </Button>
            </Card>
          </Col>
        </Row>
      </Form>
    </>
  );
}
