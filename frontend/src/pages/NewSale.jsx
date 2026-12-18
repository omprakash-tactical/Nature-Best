import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Alert, App, Button, Card, Checkbox, Col, DatePicker, Descriptions, Form, Input, InputNumber, Radio, Row, Select, Space, Table, Tag } from "antd";
import { DeleteOutlined, PlusOutlined, PrinterOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api, { errorText } from "../api";
import { useAuth } from "../auth";
import { AreaSelect, CustomerSelect, PageHead, RemoteSelect } from "../components/common";
import { iso, money, qty, useGet } from "../utils";
import { CHANNELS } from "./ChannelRates";

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

export default function NewSale() {
  const { can, areas, areaParam } = useAuth();
  const { modal, message } = App.useApp();
  const nav = useNavigate();
  const [form] = Form.useForm();
  const [catalog, setCatalog] = useState([]); // what can be billed now: product, stock, this channel's rate and MOQ
  const [customer, setCustomer] = useState(null);
  const [busy, setBusy] = useState(false);
  const [addingNew, setAddingNew] = useState(false);   // typing a brand-new customer instead of picking one
  const [last, setLast] = useState(null);
  const canChangeRate = can("sales", "edit");

  const areaId = Form.useWatch("area_id", form);
  const items = Form.useWatch("items", form) || [];
  const channel = Form.useWatch("channel", form) || "DOOR_TO_DOOR";
  const fromMaster = !!Form.useWatch("from_master", form);
  const { data: channelRules } = useGet("/channels");
  const rule = (channelRules || []).find((c) => c.code === channel) || {};
  const catById = Object.fromEntries(catalog.map((c) => [c.product_id, c]));
  const mode = Form.useWatch("payment_mode", form);
  const paidInput = Form.useWatch("amount_paid", form);

  const lines = items.map((it) => {
    const info = catById[it?.product_id] || {};
    const rate = it?.selling_rate ?? (info.rate ? +info.rate : 0);
    const gross = r2((+it?.quantity || 0) * (+rate || 0));
    const belowMoq = info.min_qty && it?.quantity && +it.quantity < +info.min_qty;
    return { gross, disc: +it?.discount || 0, total: r2(gross - (+it?.discount || 0)), info, belowMoq };
  });
  const total = r2(lines.reduce((a, l) => a + l.total, 0));
  const paid = mode === "UDHAR" ? 0 : mode === "MIXED" ? +paidInput || 0 : total;
  const udhar = r2(Math.max(total - paid, 0));
  const belowMin = +rule.min_order_value > 0 && total > 0 && total < +rule.min_order_value;
  const newBalance = customer ? r2(+customer.balance + udhar) : 0;
  const overLimit = customer && +customer.credit_limit > 0 && newBalance > +customer.credit_limit;

  // default area: the one selected in the header, or the user's only area
  useEffect(() => {
    if (!form.getFieldValue("area_id")) {
      const a = areaParam.area ? +areaParam.area : areas.length === 1 ? areas[0].id : undefined;
      if (a) form.setFieldValue("area_id", a);
    }
  }, [areaParam.area, areas, form]);

  // the product list (stock, price, MOQ) depends on the area, the channel and where the goods come from
  useEffect(() => {
    setCustomer(null);
    setAddingNew(false);
    setCatalog([]);
    form.setFieldsValue({ customer_id: undefined, items: [{ quantity: 1, discount: 0 }] });
    if (!areaId) return;
    api.get("/sales/catalog", { params: { area: areaId, channel, source: fromMaster ? "master" : "area" } })
      .then((r) => setCatalog(r.data)).catch((e) => message.error(errorText(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areaId, channel, fromMaster, form]);

  // a channel that doesn't allow udhar (online) can't keep a udhar payment mode; "from master" is for bulk channels only
  useEffect(() => {
    if (channel === "DOOR_TO_DOOR") form.setFieldValue("from_master", false);
    if (channel === "ONLINE" && ["MIXED", "UDHAR", "CASH"].includes(form.getFieldValue("payment_mode"))) form.setFieldValue("payment_mode", "UPI");
  }, [channel, form]);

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
      channel: v.channel, order_ref: v.order_ref || "", from_master: !!v.from_master && channel !== "DOOR_TO_DOOR",
      ...(v.payment_mode === "MIXED" ? { paid_mode: v.paid_mode || "CASH" } : {}),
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
      form.resetFields(["items", "customer_id", "amount_paid", "notes", "order_ref", "new_name", "new_phone", "new_address"]);
      setAddingNew(false);
      form.setFieldValue("items", [{ quantity: 1, discount: 0 }]);
      setCustomer(null);
      api.get("/sales/catalog", { params: { area: v.area_id, channel, source: fromMaster ? "master" : "area" } }).then((c) => setCatalog(c.data)).catch(() => {});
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
            initialValues={{ sale_date: dayjs(), channel: "DOOR_TO_DOOR", payment_mode: "CASH", paid_mode: "CASH", items: [{ quantity: 1, discount: 0 }] }}>
        <Card size="small" style={{ marginBottom: 12 }}>
          <Row gutter={12} align="middle">
            <Col xs={24} md={14}>
              <Form.Item name="channel" label="Selling channel" required style={{ marginBottom: 0 }}>
                <Radio.Group buttonStyle="solid">
                  {CHANNELS.map((c) => <Radio.Button key={c.code} value={c.code} disabled={channelRules && channelRules.find((x) => x.code === c.code)?.is_active === false}>{c.name}</Radio.Button>)}
                </Radio.Group>
              </Form.Item>
            </Col>
            <Col xs={24} md={10}>
              <span className="muted" style={{ fontSize: 12 }}>
                {channel === "DOOR_TO_DOOR" && "Sold from the area's stock at the area price. Walk-in allowed."}
                {channel === "WHOLESALE" && `Bulk buyers (shops, traders). Wholesale rates and MOQ apply${+rule.min_order_value ? `, minimum bill ${money(rule.min_order_value)}` : ""}. Credit allowed.`}
                {channel === "ONLINE" && "Website / app / WhatsApp orders. Online rates apply. Paid in full, no udhar."}
              </span>
            </Col>
          </Row>
        </Card>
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
                <Form.Item name="customer_id" rules={[{ required: channel !== "DOOR_TO_DOOR", message: "Select the customer" }]} label={<>{channel === "DOOR_TO_DOOR" ? "Customer (empty = walk-in)" : channel === "WHOLESALE" ? "Wholesale customer" : "Customer"} {areaId && <a style={{ marginLeft: 8 }} onClick={() => { form.setFieldValue("customer_id", undefined); setCustomer(null); setAddingNew(true); }}>+ New customer</a>}</>}>
                  <CustomerSelect areaId={areaId} type={channel === "WHOLESALE" ? "WHOLESALE" : undefined} disabled={!areaId} onChange={(v) => { form.setFieldValue("customer_id", v); loadCustomer(v); }} />
                </Form.Item>
              )}
            </Col>
          </Row>
          {channel !== "DOOR_TO_DOOR" && (
            <Row gutter={12}>
              <Col xs={24} md={8}>
                <Form.Item name="order_ref" label={channel === "ONLINE" ? "Online order id" : "Customer PO / order no."} rules={[{ required: channel === "ONLINE", message: "Enter the order id" }]}>
                  <Input maxLength={60} />
                </Form.Item>
              </Col>
              {can("master_stock", "edit") && (
                <Col xs={24} md={16}>
                  <Form.Item name="from_master" valuePropName="checked" style={{ marginTop: 30 }}>
                    <Checkbox>Serve from <b>master stock</b> (warehouse bulk / packs) instead of this area's stock</Checkbox>
                  </Form.Item>
                </Col>
              )}
            </Row>
          )}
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
                         { title: "Product", width: 320, render: (_, f) => (
                           <Form.Item name={[f.name, "product_id"]} rules={[{ required: true, message: "Select product" }]} noStyle>
                             <Select showSearch optionFilterProp="label" style={{ width: 310 }} disabled={!areaId}
                                     placeholder={fromMaster ? "Product in master stock" : "Product in this area's stock"}
                                     notFoundContent={areaId ? "Nothing in stock" : "Choose the area first"}
                                     options={catalog.map((c) => ({ value: c.product_id, label: `${c.product_name} · ${qty(c.quantity)} ${c.unit} left${c.rate ? "" : " · no rate"}`, disabled: !c.rate }))}
                                     onChange={(v) => { form.setFieldValue(["items", f.name, "product_id"], v); form.setFieldValue(["items", f.name, "selling_rate"], undefined);
                                                       const c = catById[v]; if (c && +c.min_qty > 0.001) form.setFieldValue(["items", f.name, "quantity"], +c.min_qty); }} />
                           </Form.Item>
                         ) },
                         { title: "In stock", width: 90, align: "right", render: (_, f) => {
                           const i = lines[f.name]?.info;
                           return i?.quantity !== undefined ? <span style={{ color: +i.quantity < (+items[f.name]?.quantity || 0) ? "#dc2626" : undefined }}>{qty(i.quantity)}</span> : "—";
                         } },
                         { title: "MOQ", width: 80, align: "right", render: (_, f) => {
                           const l = lines[f.name];
                           return l?.info?.min_qty && +l.info.min_qty > 0.001 ? <span style={{ color: l.belowMoq ? "#dc2626" : undefined, fontWeight: l.belowMoq ? 600 : 400 }}>{qty(l.info.min_qty)}</span> : <span className="muted">—</span>;
                         } },
                         { title: "Qty", width: 100, render: (_, f) => <Form.Item name={[f.name, "quantity"]} rules={[{ required: true }]} noStyle><InputNumber min={0.001} style={{ width: 95 }} status={lines[f.name]?.belowMoq ? "error" : undefined} /></Form.Item> },
                         { title: "Rate ₹", width: 120, render: (_, f) => (
                           <Form.Item name={[f.name, "selling_rate"]} noStyle>
                             <InputNumber min={0} style={{ width: 115 }} disabled={!canChangeRate}
                                          placeholder={lines[f.name]?.info?.rate ? (+lines[f.name].info.rate).toFixed(2) : "—"} />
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
                  {channel !== "ONLINE" && <Radio.Button value="CASH">Cash</Radio.Button>}
                  <Radio.Button value="UPI">UPI</Radio.Button>
                  <Radio.Button value="BANK">Bank</Radio.Button>
                  {rule.allow_udhar !== false && <Radio.Button value="MIXED" disabled={!customer && !addingNew}>Part paid</Radio.Button>}
                  {rule.allow_udhar !== false && <Radio.Button value="UDHAR" disabled={!customer && !addingNew}>Full udhar</Radio.Button>}
                </Radio.Group>
              </Form.Item>
              {!customer && !addingNew && <div className="muted" style={{ marginTop: -12, marginBottom: 8, fontSize: 12 }}>Select a customer to give udhar.</div>}
              {mode === "MIXED" && (
                <Space align="start">
                  <Form.Item name="amount_paid" label="Amount received now ₹" rules={[{ required: true }]}>
                    <InputNumber min={0} max={total} style={{ width: 200 }} />
                  </Form.Item>
                  <Form.Item name="paid_mode" label="Received by">
                    <Select style={{ width: 110 }} options={["CASH", "UPI", "BANK"].map((m) => ({ value: m, label: m }))} />
                  </Form.Item>
                </Space>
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
              {belowMin && <Alert type="error" showIcon style={{ marginTop: 8 }} message={`${CHANNELS.find((c) => c.code === channel)?.name} bills must be at least ${money(rule.min_order_value)}.`} />}
              {lines.some((l) => l.belowMoq) && <Alert type="error" showIcon style={{ marginTop: 8 }} message="A quantity is below the minimum order quantity (MOQ) of this channel." />}
              <Button type="primary" size="large" block style={{ marginTop: 12 }} loading={busy} onClick={() => submit(false)} disabled={!total || belowMin || lines.some((l) => l.belowMoq)}>
                Save bill
              </Button>
            </Card>
          </Col>
        </Row>
      </Form>
    </>
  );
}
