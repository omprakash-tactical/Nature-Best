import { useState } from "react";
import { Alert, Button, Checkbox, Col, DatePicker, Descriptions, Drawer, Form, Input, InputNumber, Popconfirm, Row, Select, Space, Table, Tag } from "antd";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api from "../api";
import { useAuth } from "../auth";
import { DistributorSelect, PageHead, ProductSelect, StatusTag } from "../components/common";
import FormModal from "../components/FormModal";
import { dmy, iso, money, qty, save, useGet, useList } from "../utils";
import { SUPPLIER_TYPES } from "./Distributors";

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
function lineTotals(it = {}) {
  const gross = r2((+it.quantity || 0) * (+it.buying_rate || 0));
  const disc = +it.discount || 0;
  const tax = r2((gross - disc) * (+it.tax_percent || 0) / 100);
  return { gross, disc, tax, total: r2(gross - disc + tax) };
}

function NewPurchase({ open, onClose, onSaved, editing }) {
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const items = Form.useWatch("items", form) || [];
  const sums = items.reduce((a, it) => { const t = lineTotals(it); return { sub: a.sub + t.gross, disc: a.disc + t.disc, tax: a.tax + t.tax, total: a.total + t.total }; },
                            { sub: 0, disc: 0, tax: 0, total: 0 });

  const submit = async () => {
    const v = await form.validateFields();
    setBusy(true);
    const body = {
      ...v, purchase_date: iso(v.purchase_date),
      items: v.items.map((i) => ({ ...i, expiry_date: iso(i.expiry_date) || null })),
    };
    const r = await save(() => (editing ? api.put(`/purchases/${editing.id}`, body) : api.post("/purchases", body)),
                         v.add_to_stock ? "Purchase saved and added to stock" : "Purchase saved (not yet in stock)");
    setBusy(false);
    if (r) { form.resetFields(); onSaved(); onClose(); }
  };

  return (
    <Drawer open={open} onClose={onClose} width={1100} title={editing ? `Edit purchase ${editing.purchase_number}` : "New purchase"} destroyOnHidden
            extra={<Space><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={submit}>Save purchase</Button></Space>}>
      <Form form={form} layout="vertical" requiredMark="optional"
            initialValues={editing ? {
              purchase_date: dayjs(editing.purchase_date), distributor_id: editing.distributor_id, bill_number: editing.bill_number,
              notes: editing.notes, add_to_stock: editing.add_to_stock,
              items: editing.items.map((i) => ({ product_id: i.product_id, quantity: +i.quantity, buying_rate: +i.buying_rate, discount: +i.discount,
                                                 tax_percent: +i.tax_percent, batch_number: i.batch_number, description: i.description,
                                                 expiry_date: i.expiry_date ? dayjs(i.expiry_date) : undefined })),
            } : { purchase_date: dayjs(), add_to_stock: true, amount_paid: 0, payment_mode: "BANK",
                  items: [{ quantity: 1, discount: 0, tax_percent: 0 }] }}>
        <Row gutter={12}>
          <Col xs={24} md={6}><Form.Item name="purchase_date" label="Date" rules={[{ required: true }]}><DatePicker format="DD-MM-YYYY" style={{ width: "100%" }} disabledDate={(d) => d.isAfter(dayjs(), "day")} /></Form.Item></Col>
          <Col xs={24} md={14}><Form.Item name="distributor_id" label="Distributor / manufacturer / supplier" rules={[{ required: true }]}><DistributorSelect /></Form.Item></Col>
          <Col xs={24} md={4}><Form.Item name="bill_number" label="Supplier bill no."><Input /></Form.Item></Col>
        </Row>

        <Form.List name="items" rules={[{ validator: async (_, v) => { if (!v?.length) throw new Error("Add at least one item"); } }]}>
          {(fields, { add, remove }) => (
            <>
              <Table size="small" pagination={false} rowKey="key" dataSource={fields} scroll={{ x: 1000 }}
                     columns={[
                       { title: "Product", width: 260, render: (_, f) => <Form.Item name={[f.name, "product_id"]} rules={[{ required: true, message: "Select" }]} noStyle><ProductSelect params={{ is_active: true, kind: "BULK" }} style={{ width: 250 }} /></Form.Item> },
                       { title: "Qty", width: 90, render: (_, f) => <Form.Item name={[f.name, "quantity"]} rules={[{ required: true }]} noStyle><InputNumber min={0.001} style={{ width: 85 }} /></Form.Item> },
                       { title: "Buying rate ₹", width: 110, render: (_, f) => <Form.Item name={[f.name, "buying_rate"]} rules={[{ required: true, message: "Rate" }]} noStyle><InputNumber min={0} style={{ width: 105 }} /></Form.Item> },
                       { title: "Discount ₹", width: 100, render: (_, f) => <Form.Item name={[f.name, "discount"]} noStyle><InputNumber min={0} style={{ width: 95 }} /></Form.Item> },
                       { title: "Tax %", width: 80, render: (_, f) => <Form.Item name={[f.name, "tax_percent"]} noStyle><InputNumber min={0} max={100} style={{ width: 75 }} /></Form.Item> },
                       { title: "Batch", width: 100, render: (_, f) => <Form.Item name={[f.name, "batch_number"]} noStyle><Input style={{ width: 95 }} /></Form.Item> },
                       { title: "Expiry", width: 130, render: (_, f) => <Form.Item name={[f.name, "expiry_date"]} noStyle><DatePicker format="DD-MM-YYYY" style={{ width: 125 }} /></Form.Item> },
                       { title: "Description", render: (_, f) => <Form.Item name={[f.name, "description"]} noStyle><Input /></Form.Item> },
                       { title: "Total", width: 110, align: "right", render: (_, f) => money(lineTotals(items[f.name]).total) },
                       { width: 40, render: (_, f) => <Button type="text" danger icon={<DeleteOutlined />} onClick={() => remove(f.name)} disabled={fields.length === 1} /> },
                     ]} />
              <Button style={{ marginTop: 8 }} icon={<PlusOutlined />} onClick={() => add({ quantity: 1, discount: 0, tax_percent: 0 })}>Add item</Button>
            </>
          )}
        </Form.List>

        <Row gutter={24} style={{ marginTop: 20 }}>
          <Col xs={24} md={12}>
            <Form.Item name="notes" label="Notes"><Input.TextArea rows={3} /></Form.Item>
            <Form.Item name="add_to_stock" valuePropName="checked" style={{ marginBottom: 0 }}>
              <Checkbox><b>Add these items to stock now</b></Checkbox>
            </Form.Item>
            <div className="muted" style={{ fontSize: 12 }}>Untick if the goods haven't arrived — you can post it to stock later from the purchase.</div>
          </Col>
          <Col xs={24} md={12}>
            <Descriptions size="small" column={1} bordered items={[
              { label: "Sub-total", children: money(sums.sub) },
              { label: "Discount", children: money(sums.disc) },
              { label: "Tax", children: money(sums.tax) },
              { label: <b>Grand total</b>, children: <b>{money(sums.total)}</b> },
            ]} />
            {!editing ? (
              <Row gutter={8} style={{ marginTop: 12 }}>
                <Col span={16}>
                  <Form.Item name="amount_paid" label="Amount paid to supplier now ₹"
                             rules={[{ validator: async (_, v) => { if (+v > r2(sums.total) + 0.001) throw new Error("More than the bill total"); } }]}>
                    <InputNumber min={0} style={{ width: "100%" }} addonAfter={<a onClick={() => form.setFieldValue("amount_paid", r2(sums.total))}>Full</a>} />
                  </Form.Item>
                </Col>
                <Col span={8}><Form.Item name="payment_mode" label="Paid by"><Select options={["CASH", "UPI", "BANK"].map((m) => ({ value: m, label: m }))} /></Form.Item></Col>
              </Row>
            ) : <div className="muted" style={{ marginTop: 12 }}>Supplier payments already made are kept. Record more from the purchase screen (Pay supplier).</div>}
          </Col>
        </Row>
      </Form>
    </Drawer>
  );
}

function PurchaseDrawer({ id, onClose, onChanged }) {
  const { can } = useAuth();
  const { data: p, reload } = useGet(id ? `/purchases/${id}` : null, {}, [id]);
  const [paying, setPaying] = useState(false);
  const [editing, setEditing] = useState(false);
  if (!id) return null;
  const post = async () => { if (await save(() => api.post(`/purchases/${id}/post-to-stock`), "Added to stock")) { reload(); onChanged(); } };
  const del = async () => { if (await save(() => api.delete(`/purchases/${id}`), "Purchase deleted")) { onChanged(); onClose(); } };
  return (
    <Drawer open onClose={onClose} width={900} title={p ? `Purchase ${p.purchase_number}` : "Purchase"}
            extra={p && (
              <Space>
                {can("purchases", "edit") && +p.balance_due > 0 && <Button type="primary" ghost onClick={() => setPaying(true)}>Pay supplier</Button>}
                {!p.stock_posted && can("purchases", "edit") && <Button onClick={() => setEditing(true)}>Edit</Button>}
                {!p.stock_posted && can("purchases", "create") && <Popconfirm title="Add all items of this purchase to stock?" onConfirm={post}><Button type="primary">Post to stock</Button></Popconfirm>}
                {!p.stock_posted && can("purchases", "delete") && <Popconfirm title="Delete this purchase?" onConfirm={del}><Button danger>Delete</Button></Popconfirm>}
              </Space>
            )}>
      {p && (
        <>
          {!p.stock_posted && <Alert type="warning" showIcon style={{ marginBottom: 12 }} message="This purchase is not in stock yet." />}
          <Descriptions bordered size="small" column={2} items={[
            { label: "Date", children: dmy(p.purchase_date) }, { label: "Received into", children: "Master stock" },
            { label: "Supplier", children: <>{p.distributor_name} <Tag>{SUPPLIER_TYPES[p.supplier_type]}</Tag></> }, { label: "Supplier bill", children: p.bill_number || "—" },
            { label: "Payment", children: <><StatusTag value={p.payment_status} /> paid {money(p.amount_paid)} · <b style={{ color: +p.balance_due > 0 ? "#dc2626" : undefined }}>due {money(p.balance_due)}</b></> },
            { label: "In stock", children: p.stock_posted ? <Tag color="green">Yes · {dmy(p.stock_posted_at)}</Tag> : <Tag color="orange">No</Tag> },
            { label: "Notes", children: p.notes || "—", span: 2 },
          ]} />
          <Table style={{ marginTop: 16 }} rowKey="id" size="small" pagination={false} dataSource={p.items}
                 columns={[
                   { title: "Product", dataIndex: "product_name" },
                   { title: "Qty", dataIndex: "quantity", align: "right", render: (v, r) => `${qty(v)} ${r.unit}` },
                   { title: "Rate", dataIndex: "buying_rate", align: "right", render: money },
                   { title: "Disc.", dataIndex: "discount", align: "right", render: money },
                   { title: "Tax %", dataIndex: "tax_percent", align: "right" },
                   { title: "Batch / expiry", render: (_, r) => [r.batch_number, r.expiry_date && dmy(r.expiry_date)].filter(Boolean).join(" · ") },
                   { title: "Total", dataIndex: "line_total", align: "right", render: money },
                 ]}
                 summary={() => (
                   <Table.Summary.Row>
                     <Table.Summary.Cell index={0} colSpan={6} align="right">Sub-total {money(p.sub_total)} · discount {money(p.discount_total)} · tax {money(p.tax_total)} · <b>Grand total</b></Table.Summary.Cell>
                     <Table.Summary.Cell index={1} align="right"><b>{money(p.grand_total)}</b></Table.Summary.Cell>
                   </Table.Summary.Row>
                 )} />
          {p.payments?.length > 0 && (
            <Table style={{ marginTop: 16 }} rowKey="id" size="small" pagination={false} dataSource={p.payments} title={() => <b>Payments to supplier</b>}
                   columns={[{ title: "Date", dataIndex: "payment_date", render: dmy }, { title: "Mode", dataIndex: "mode", render: (v) => <StatusTag value={v} /> },
                             { title: "Remarks", dataIndex: "remarks" }, { title: "By", dataIndex: "created_by_name" },
                             { title: "Amount", dataIndex: "amount", align: "right", render: money }]} />
          )}
          <FormModal open={paying} title={`Pay supplier — due ${money(p.balance_due)}`} width={420} onClose={() => setPaying(false)} onSaved={() => { reload(); onChanged(); }}
                     initialValues={{ amount: +p.balance_due, mode: "BANK", payment_date: dayjs() }}
                     onSubmit={(v) => api.post(`/purchases/${id}/payments`, { ...v, payment_date: iso(v.payment_date) })}>
            <Form.Item name="amount" label="Amount ₹" rules={[{ required: true }]}><InputNumber min={0.01} max={+p.balance_due} style={{ width: "100%" }} /></Form.Item>
            <Form.Item name="mode" label="Paid by"><Select options={["CASH", "UPI", "BANK"].map((m) => ({ value: m, label: m }))} /></Form.Item>
            <Form.Item name="payment_date" label="Date"><DatePicker format="DD-MM-YYYY" style={{ width: "100%" }} disabledDate={(d) => d.isAfter(dayjs(), "day")} /></Form.Item>
            <Form.Item name="remarks" label="Remarks"><Input /></Form.Item>
          </FormModal>
          <NewPurchase open={editing} editing={p} onClose={() => setEditing(false)} onSaved={() => { reload(); onChanged(); }} />
        </>
      )}
    </Drawer>
  );
}

export default function Purchases() {
  const { can } = useAuth();
  const [search, setSearch] = useState("");
  const [posted, setPosted] = useState();
  const [pay, setPay] = useState();
  const [dates, setDates] = useState(null);
  const [creating, setCreating] = useState(false);
  const [view, setView] = useState(null);
  const { rows, loading, reload, pagination } = useList("/purchases", {
    search: search || undefined, stock_posted: posted, payment_status: pay,
    date_from: iso(dates?.[0]), date_to: iso(dates?.[1]),
  });

  return (
    <>
      <PageHead title="Purchases (into master stock)">
        <Input.Search placeholder="Number, bill, distributor" allowClear onSearch={setSearch} style={{ width: 240 }} />
        <DatePicker.RangePicker format="DD-MM-YYYY" value={dates} onChange={setDates} />
        <Select allowClear placeholder="In stock?" style={{ width: 130 }} value={posted} onChange={setPosted}
                options={[{ value: true, label: "In stock" }, { value: false, label: "Not in stock" }]} />
        <Select allowClear placeholder="Payment" style={{ width: 130 }} value={pay} onChange={setPay}
                options={["UNPAID", "PARTIAL", "PAID"].map((m) => ({ value: m, label: m }))} />
        {can("purchases", "create") && <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>New purchase</Button>}
      </PageHead>
      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 900 }}
             onRow={(r) => ({ onClick: () => setView(r.id), style: { cursor: "pointer" } })}
             columns={[
               { title: "Number", dataIndex: "purchase_number" },
               { title: "Date", dataIndex: "purchase_date", render: dmy },
               { title: "Supplier", dataIndex: "distributor_name", render: (v, r) => <>{v} <Tag>{SUPPLIER_TYPES[r.supplier_type]}</Tag></> },
               { title: "Bill no.", dataIndex: "bill_number" },
               { title: "Total", dataIndex: "grand_total", align: "right", render: money },
               { title: "Due", dataIndex: "balance_due", align: "right", render: (v) => (+v ? <span style={{ color: "#dc2626" }}>{money(v)}</span> : "") },
               { title: "Payment", dataIndex: "payment_status", render: (v) => <StatusTag value={v} /> },
               { title: "Stock", dataIndex: "stock_posted", render: (v) => (v ? <Tag color="green">In stock</Tag> : <Tag color="orange">Pending</Tag>) },
             ]} />
      <NewPurchase open={creating} onClose={() => setCreating(false)} onSaved={reload} />
      <PurchaseDrawer id={view} onClose={() => setView(null)} onChanged={reload} />
    </>
  );
}
