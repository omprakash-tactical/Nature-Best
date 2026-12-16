import { useState } from "react";
import { Button, Checkbox, DatePicker, Form, Input, InputNumber, Radio, Select, Space, Table, Tabs, Tag, Typography } from "antd";
import { EditOutlined, PlusOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api from "../api";
import { useAuth } from "../auth";
import { AreaSelect, PageHead, ProductSelect } from "../components/common";
import FormModal from "../components/FormModal";
import { dmy, dmyhm, iso, money, qty, useList } from "../utils";

const MV_COLORS = { PURCHASE: "green", OPENING: "blue", SALE: "default", SALE_RETURN: "cyan", DAMAGE: "red", ADJUSTMENT: "orange", SETTLEMENT: "purple", TRANSFER_IN: "geekblue" };

function PricingModal({ row, onClose, onSaved }) {
  return (
    <FormModal open={!!row} title={row ? `Selling price — ${row.product_name} (${row.area_name})` : ""} onClose={onClose} onSaved={onSaved}
               initialValues={row && { pricing_method: row.pricing_method, markup_percent: +row.markup_percent, selling_rate: +row.selling_rate }}
               onSubmit={(v) => api.put(`/stock/${row.id}`, v)}>
      {(form) => (
        <>
          <Typography.Paragraph>Buying rate (average cost): <b>{money(row?.buying_rate)}</b></Typography.Paragraph>
          <Form.Item name="pricing_method" label="How should the selling price be set?">
            <Radio.Group>
              <Radio.Button value="FIXED">Fixed selling rate</Radio.Button>
              <Radio.Button value="PERCENTAGE">% on buying rate</Radio.Button>
            </Radio.Group>
          </Form.Item>
          <Form.Item noStyle shouldUpdate>
            {() => {
              const m = form.getFieldValue("pricing_method");
              const pct = +form.getFieldValue("markup_percent") || 0;
              const calc = Math.round(+row?.buying_rate * (1 + pct / 100) * 100) / 100;
              return m === "PERCENTAGE" ? (
                <>
                  <Form.Item name="markup_percent" label="Markup %" rules={[{ required: true }]}>
                    <InputNumber min={0} max={1000} addonAfter="%" style={{ width: 200 }} />
                  </Form.Item>
                  <Typography.Paragraph>Selling rate = {money(row?.buying_rate)} × (1 + {pct}%) = <b>{money(calc)}</b>
                    <br /><span className="muted">It updates automatically when the buying rate changes after new purchases.</span></Typography.Paragraph>
                </>
              ) : (
                <>
                  <Form.Item name="selling_rate" label="Selling rate ₹" rules={[{ required: true }]}>
                    <InputNumber min={0.01} style={{ width: 200 }} />
                  </Form.Item>
                  {+form.getFieldValue("selling_rate") > 0 && (
                    <Typography.Paragraph className="muted">
                      Margin: {(((+form.getFieldValue("selling_rate") - +row?.buying_rate) / +row?.buying_rate) * 100 || 0).toFixed(1)}% on buying rate
                    </Typography.Paragraph>
                  )}
                </>
              );
            }}
          </Form.Item>
        </>
      )}
    </FormModal>
  );
}

function StockList() {
  const { can, areaParam } = useAuth();
  const [search, setSearch] = useState("");
  const [low, setLow] = useState(false);
  const [edit, setEdit] = useState(null);
  const [manual, setManual] = useState(false);
  const { rows, loading, reload, pagination } = useList("/stock", { ...areaParam, search: search || undefined, low: low || undefined }, { pageSize: 50 });

  return (
    <>
      <div className="toolbar">
        <Input.Search placeholder="Product or SKU" allowClear onSearch={setSearch} style={{ width: 220 }} />
        <Checkbox checked={low} onChange={(e) => setLow(e.target.checked)}>Low stock only</Checkbox>
        {can("stock", "create") && <Button icon={<PlusOutlined />} onClick={() => setManual(true)}>Manual entry</Button>}
      </div>
      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 1000 }}
             columns={[
               { title: "Product", dataIndex: "product_name", render: (v, r) => <>{v} <span className="muted">· {r.sku}</span></> },
               { title: "Area", dataIndex: "area_name" },
               { title: "Quantity", dataIndex: "quantity", align: "right",
                 render: (v, r) => <span style={{ color: r.is_low ? "#dc2626" : undefined, fontWeight: 500 }}>{qty(v)} {r.unit} {r.is_low && <Tag color="red">Low</Tag>}</span> },
               { title: "Buying rate", dataIndex: "buying_rate", align: "right", render: money },
               { title: "Selling rate", dataIndex: "selling_rate", align: "right", render: (v) => (+v ? money(v) : <Tag color="orange">Not set</Tag>) },
               { title: "Pricing", render: (_, r) => (r.pricing_method === "PERCENTAGE" ? <Tag color="blue">+{+r.markup_percent}%</Tag> : <Tag>Fixed</Tag>) },
               { title: "Stock value", dataIndex: "stock_value", align: "right", render: money },
               { title: "", width: 80, render: (_, r) => can("stock", "edit") && <Button size="small" icon={<EditOutlined />} onClick={() => setEdit(r)}>Edit</Button> },
             ]} />
      <PricingModal row={edit} onClose={() => setEdit(null)} onSaved={reload} />
      <FormModal open={manual} title="Manual stock entry" onClose={() => setManual(false)} onSaved={reload}
                 initialValues={{ movement_type: "OPENING", date: dayjs(), area_id: areaParam.area ? +areaParam.area : undefined }}
                 onSubmit={(v) => api.post("/stock/manual-entry", { ...v, date: iso(v.date) })}>
        {(form) => (
          <>
            <Form.Item name="movement_type" label="Type">
              <Radio.Group>
                <Radio.Button value="OPENING">Opening / stock in</Radio.Button>
                <Radio.Button value="DAMAGE">Damage / wastage</Radio.Button>
                <Radio.Button value="ADJUSTMENT">Correction (+/−)</Radio.Button>
              </Radio.Group>
            </Form.Item>
            <Form.Item name="area_id" label="Area" rules={[{ required: true }]}><AreaSelect /></Form.Item>
            <Form.Item name="product_id" label="Product" rules={[{ required: true }]}><ProductSelect /></Form.Item>
            <Space>
              <Form.Item noStyle shouldUpdate={(a, b) => a.movement_type !== b.movement_type}>
                {() => (
                  <Form.Item name="quantity" label="Quantity" rules={[{ required: true }]}
                             extra={form.getFieldValue("movement_type") === "ADJUSTMENT" ? "Negative to reduce stock" : undefined}>
                    <InputNumber style={{ width: 160 }} />
                  </Form.Item>
                )}
              </Form.Item>
              <Form.Item noStyle shouldUpdate>
                {() => form.getFieldValue("movement_type") === "OPENING" && (
                  <Form.Item name="unit_cost" label="Buying rate ₹" rules={[{ required: true }]}><InputNumber min={0} style={{ width: 160 }} /></Form.Item>
                )}
              </Form.Item>
              <Form.Item name="date" label="Date"><DatePicker format="DD-MM-YYYY" /></Form.Item>
            </Space>
            <Form.Item name="reason" label="Reason (required)" rules={[{ required: true }]}><Input /></Form.Item>
          </>
        )}
      </FormModal>
    </>
  );
}

function Movements() {
  const { areaParam } = useAuth();
  const [type, setType] = useState();
  const [product, setProduct] = useState();
  const { rows, loading, pagination } = useList("/stock/movements", { ...areaParam, type, product }, { pageSize: 50 });
  return (
    <>
      <div className="toolbar">
        <ProductSelect style={{ width: 260 }} value={product} onChange={setProduct} />
        <Select allowClear placeholder="Type" style={{ width: 160 }} value={type} onChange={setType}
                options={Object.keys(MV_COLORS).map((k) => ({ value: k, label: k.replace("_", " ") }))} />
      </div>
      <Table rowKey="id" size="small" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 900 }}
             columns={[
               { title: "Date", dataIndex: "movement_date", render: dmy },
               { title: "Product", dataIndex: "product_name" },
               { title: "Area", dataIndex: "area_name" },
               { title: "Type", dataIndex: "movement_type", render: (v) => <Tag color={MV_COLORS[v]}>{v.replace("_", " ")}</Tag> },
               { title: "Qty", dataIndex: "quantity", align: "right", render: (v) => <span style={{ color: +v < 0 ? "#dc2626" : "#15803d" }}>{+v > 0 ? "+" : ""}{qty(v)}</span> },
               { title: "Unit cost", dataIndex: "unit_cost", align: "right", render: money },
               { title: "Reason / reference", dataIndex: "reason" },
               { title: "By", dataIndex: "created_by_name" },
               { title: "At", dataIndex: "created_at", render: dmyhm },
             ]} />
    </>
  );
}

export default function Stock() {
  return (
    <>
      <PageHead title="Area stock" />
      <Tabs items={[{ key: "s", label: "Stock in my areas", children: <StockList /> },
                    { key: "m", label: "Stock movements (ledger)", children: <Movements /> }]} />
    </>
  );
}
