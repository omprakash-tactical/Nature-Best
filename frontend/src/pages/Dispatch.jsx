import { useEffect, useState } from "react";
import { Button, Col, DatePicker, Drawer, Form, Input, InputNumber, Row, Select, Space, Table, Tag, Typography, message } from "antd";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api, { errorText } from "../api";
import { useAuth } from "../auth";
import { PageHead } from "../components/common";
import { dmy, iso, money, qty, save, useList } from "../utils";

function Items({ id }) {
  const [rows, setRows] = useState(null);
  useEffect(() => { api.get(`/dispatches/${id}`).then((r) => setRows(r.data.items)).catch((e) => message.error(errorText(e))); }, [id]);
  return (
    <Table rowKey="id" size="small" loading={!rows} dataSource={rows || []} pagination={false}
           columns={[{ title: "Product", dataIndex: "product_name" }, { title: "SKU", dataIndex: "sku", render: (v) => <Tag>{v}</Tag> },
                     { title: "Qty", dataIndex: "quantity", align: "right", render: (v, r) => `${qty(v)} ${r.unit}` },
                     { title: "Cost / unit", dataIndex: "unit_cost", align: "right", render: money },
                     { title: "Value", dataIndex: "line_total", align: "right", render: money }]} />
  );
}

function NewDispatch({ open, onClose, onSaved }) {
  const { areas, areaParam } = useAuth();
  const [form] = Form.useForm();
  const [stock, setStock] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    api.get("/master-stock", { params: { in_stock: 1, page_size: 100 } }).then((r) => setStock(r.data.results)).catch(() => {});
  }, [open]);
  const byId = Object.fromEntries(stock.map((s) => [s.product_id, s]));
  const items = Form.useWatch("items", form) || [];
  const total = items.reduce((t, it) => t + (+it?.quantity || 0) * (+byId[it?.product_id]?.buying_rate || 0), 0);

  const submit = async () => {
    const v = await form.validateFields();
    setBusy(true);
    const r = await save(() => api.post("/dispatches", { dispatch_date: iso(v.dispatch_date), area_id: v.area_id, notes: v.notes || "",
                                                           items: v.items.map((i) => ({ product_id: i.product_id, quantity: i.quantity })) }), "Stock dispatched");
    setBusy(false);
    if (r) { onSaved(); onClose(); }
  };

  return (
    <Drawer open={open} onClose={onClose} width={820} title="Dispatch stock to an area" destroyOnHidden
            extra={<Space><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={submit}>Dispatch</Button></Space>}>
      <Form form={form} layout="vertical" requiredMark="optional"
            initialValues={{ dispatch_date: dayjs(), area_id: areaParam.area ? +areaParam.area : areas.length === 1 ? areas[0].id : undefined, items: [{}] }}>
        <Row gutter={12}>
          <Col span={8}><Form.Item name="dispatch_date" label="Date" rules={[{ required: true }]}>
            <DatePicker format="DD-MM-YYYY" style={{ width: "100%" }} disabledDate={(d) => d.isAfter(dayjs(), "day")} /></Form.Item></Col>
          <Col span={16}><Form.Item name="area_id" label="Send to area" rules={[{ required: true }]}>
            <Select placeholder="Select area" showSearch optionFilterProp="label" options={areas.map((a) => ({ value: a.id, label: `${a.name} (${a.code})` }))} /></Form.Item></Col>
        </Row>
        <Form.List name="items">
          {(fields, { add, remove }) => (
            <>
              <Table size="small" pagination={false} rowKey="key" dataSource={fields}
                     columns={[
                       { title: "Product (master stock)", render: (_, f) => (
                         <Form.Item name={[f.name, "product_id"]} rules={[{ required: true, message: "Select" }]} noStyle>
                           <Select showSearch optionFilterProp="label" style={{ width: 360 }} placeholder="Packed product"
                                   options={stock.map((s) => ({ value: s.product_id, label: `${s.product_name} · ${qty(s.quantity)} ${s.unit} available` }))} />
                         </Form.Item>) },
                       { title: "Qty", width: 120, render: (_, f) => (
                         <Form.Item name={[f.name, "quantity"]} rules={[{ required: true }]} noStyle>
                           <InputNumber min={0.001} max={+byId[items[f.name]?.product_id]?.quantity || undefined} style={{ width: 110 }} />
                         </Form.Item>) },
                       { title: "Cost", width: 110, align: "right", render: (_, f) => money((+items[f.name]?.quantity || 0) * (+byId[items[f.name]?.product_id]?.buying_rate || 0)) },
                       { width: 40, render: (_, f) => <Button type="text" danger icon={<DeleteOutlined />} disabled={fields.length === 1} onClick={() => remove(f.name)} /> },
                     ]} />
              <Button style={{ marginTop: 8 }} icon={<PlusOutlined />} onClick={() => add({})}>Add product</Button>
            </>
          )}
        </Form.List>
        <Typography.Paragraph style={{ marginTop: 12 }}>Stock value sent: <b>{money(total)}</b></Typography.Paragraph>
        <Form.Item name="notes" label="Notes"><Input /></Form.Item>
      </Form>
    </Drawer>
  );
}

export default function Dispatch() {
  const { can, areaParam } = useAuth();
  const [creating, setCreating] = useState(false);
  const { rows, loading, reload, pagination } = useList("/dispatches", { ...areaParam });
  return (
    <>
      <PageHead title="Dispatch to areas">
        {can("dispatch", "create") && <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>New dispatch</Button>}
      </PageHead>
      <Typography.Paragraph type="secondary">
        A supervisor sends packed stock from master stock to an area. It moves into that area's stock at cost, and the area's executive can sell it straight away.
      </Typography.Paragraph>
      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 800 }}
             expandable={{ expandedRowRender: (r) => <Items id={r.id} /> }}
             columns={[
               { title: "Number", dataIndex: "dispatch_number" },
               { title: "Date", dataIndex: "dispatch_date", render: dmy },
               { title: "Area", render: (_, r) => <>{r.area_name} <Tag>{r.area_code}</Tag></> },
               { title: "Items", dataIndex: "item_count", align: "right" },
               { title: "Value at cost", dataIndex: "total_cost", align: "right", render: money },
               { title: "Sent by", dataIndex: "created_by_name" },
               { title: "Notes", dataIndex: "notes", ellipsis: true },
             ]} />
      <NewDispatch open={creating} onClose={() => setCreating(false)} onSaved={reload} />
    </>
  );
}
