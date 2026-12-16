import { useState } from "react";
import { Alert, Button, Col, Form, Input, InputNumber, Popconfirm, Row, Select, Space, Switch, Table, Tag, Typography } from "antd";
import { PlusOutlined } from "@ant-design/icons";
import api from "../api";
import { useAuth } from "../auth";
import { PageHead, ProductSelect } from "../components/common";
import FormModal from "../components/FormModal";
import { money, save, useGet, useList } from "../utils";

// Same arithmetic as db/queries/rates.sql: each money line is rounded to paise, then they are added up.
const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
export function calcRate({ buy_rate, sell_rate, wastage_percent, packing_charge, delivery_charge }) {
  const buy = +buy_rate || 0, sell = +sell_rate || 0;
  const wastage = r2((buy * (+wastage_percent || 0)) / 100);
  const total = r2(buy + wastage + (+packing_charge || 0) + (+delivery_charge || 0));
  const profit = r2(sell - total);
  return { buy, sell, wastage, packing: +packing_charge || 0, delivery: +delivery_charge || 0, total, profit,
           margin: sell > 0 ? r2((profit / sell) * 100) : null, markup: total > 0 ? r2((profit / total) * 100) : null };
}

const marginTag = (m) => (m === null || m === undefined ? "—" : <Tag color={m < 0 ? "red" : m < 10 ? "gold" : "green"}>{Number(m).toFixed(2)}%</Tag>);
const profitText = (p) => <span style={{ color: Number(p) < 0 ? "#dc2626" : "#15803d", fontWeight: 600 }}>{money(p)}</span>;

function Breakdown({ form }) {
  return (
    <Form.Item noStyle shouldUpdate>
      {() => {
        const c = calcRate(form.getFieldsValue(true));
        const line = (label, value, strong) => (
          <div style={{ display: "flex", justifyContent: "space-between", fontWeight: strong ? 700 : 400, padding: "2px 0" }}>
            <span>{label}</span><span>{value}</span>
          </div>
        );
        return (
          <div style={{ background: "rgba(0,0,0,.03)", borderRadius: 8, padding: "10px 14px" }} data-testid="rate-breakdown">
            {line("Buy rate", money(c.buy))}
            {line(`+ Wastage (${+form.getFieldValue("wastage_percent") || 0}% of buy rate)`, money(c.wastage))}
            {line("+ Packing charge", money(c.packing))}
            {line("+ Delivery charge", money(c.delivery))}
            <div style={{ borderTop: "1px solid #d9d9d9", margin: "4px 0" }} />
            {line("Total cost per unit", money(c.total), true)}
            {line("Sell rate", money(c.sell))}
            <div style={{ borderTop: "1px solid #d9d9d9", margin: "4px 0" }} />
            {line("Profit per unit", profitText(c.profit), true)}
            {line("Margin (on sell rate)", c.margin === null ? "—" : `${c.margin.toFixed(2)}%`, true)}
            {line("Markup (on cost)", c.markup === null ? "—" : `${c.markup.toFixed(2)}%`)}
            {c.profit < 0 && <Alert type="error" showIcon style={{ marginTop: 8 }} message="Selling below cost: every unit sold makes a loss." />}
          </div>
        );
      }}
    </Form.Item>
  );
}

export default function Rates() {
  const { can } = useAuth();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState();
  const [lossOnly, setLossOnly] = useState(false);
  const [edit, setEdit] = useState(null); // null | {} (new) | row
  const { rows, loading, reload, pagination } = useList("/rates", { search: search || undefined, category, loss_only: lossOnly ? true : undefined });
  const { data: cats } = useGet("/categories");

  return (
    <>
      <PageHead title="Rates">
        <Input.Search placeholder="Product or SKU" allowClear onSearch={setSearch} style={{ width: 220 }} />
        <Select allowClear placeholder="Category" style={{ width: 170 }} value={category} onChange={setCategory}
                options={(cats || []).map((c) => ({ value: c.id, label: c.name }))} />
        <Space size={6}><Switch checked={lossOnly} onChange={setLossOnly} /><span>Loss-making only</span></Space>
        {can("rates", "create") && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEdit({})}>New rate</Button>}
      </PageHead>
      <Typography.Paragraph type="secondary">
        Cost per unit = buy rate + wastage (% of buy rate) + packing charge + delivery charge. Profit = sell rate − cost.
      </Typography.Paragraph>
      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 1100 }}
             columns={[
               { title: "Product", render: (_, r) => <>{r.product_name} <Tag>{r.sku}</Tag></> },
               { title: "Unit", dataIndex: "unit_symbol", width: 60 },
               { title: "Buy ₹", dataIndex: "buy_rate", align: "right", render: money },
               { title: "Wastage", align: "right", render: (_, r) => `${Number(r.wastage_percent)}% · ${money(r.wastage_amount)}` },
               { title: "Packing ₹", dataIndex: "packing_charge", align: "right", render: money },
               { title: "Delivery ₹", dataIndex: "delivery_charge", align: "right", render: money },
               { title: "Total cost ₹", dataIndex: "total_cost", align: "right", render: money },
               { title: "Sell ₹", dataIndex: "sell_rate", align: "right", render: money },
               { title: "Profit / unit", dataIndex: "profit", align: "right", render: profitText },
               { title: "Margin", dataIndex: "margin_percent", align: "right", render: marginTag },
               { title: "", width: 120, render: (_, r) => (
                 <Space>
                   {can("rates", "edit") && <a onClick={() => setEdit(r)}>Edit</a>}
                   {can("rates", "delete") && (
                     <Popconfirm title="Delete this rate?" onConfirm={async () => (await save(() => api.delete(`/rates/${r.id}`), "Rate deleted")) && reload()}>
                       <a style={{ color: "#dc2626" }}>Delete</a>
                     </Popconfirm>
                   )}
                 </Space>
               ) },
             ]} />
      <FormModal open={!!edit} width={680} title={edit?.id ? `Edit rate — ${edit.product_name}` : "New rate"} onClose={() => setEdit(null)} onSaved={reload}
                 initialValues={edit?.id
                   ? { product_id: edit.product_id, buy_rate: +edit.buy_rate, sell_rate: +edit.sell_rate, wastage_percent: +edit.wastage_percent,
                       packing_charge: +edit.packing_charge, delivery_charge: +edit.delivery_charge, notes: edit.notes }
                   : { wastage_percent: 1, packing_charge: 0, delivery_charge: 0 }}
                 onSubmit={(v) => (edit?.id ? api.put(`/rates/${edit.id}`, v) : api.post("/rates", v))}>
        {(form) => (
          <Row gutter={12}>
            <Col span={24}>
              <Form.Item name="product_id" label="Product" rules={[{ required: true, message: "Select a product" }]}>
                {edit?.id ? <Select disabled options={[{ value: edit.product_id, label: `${edit.product_name} · ${edit.sku}` }]} /> : <ProductSelect />}
              </Form.Item>
            </Col>
            <Col span={12}><Form.Item name="buy_rate" label="Buy rate (₹ per unit)" rules={[{ required: true }]}><InputNumber min={0} precision={2} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="sell_rate" label="Sell rate (₹ per unit)" rules={[{ required: true }]}><InputNumber min={0} precision={2} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="wastage_percent" label="Wastage % (of buy rate)"><InputNumber min={0} max={100} precision={2} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="packing_charge" label="Packing charge (₹ per unit)"><InputNumber min={0} precision={2} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="delivery_charge" label="Delivery charge (₹ per unit)"><InputNumber min={0} precision={2} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={24}><Breakdown form={form} /></Col>
            <Col span={24} style={{ marginTop: 12 }}><Form.Item name="notes" label="Notes"><Input.TextArea rows={2} /></Form.Item></Col>
          </Row>
        )}
      </FormModal>
    </>
  );
}
