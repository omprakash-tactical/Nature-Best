import { useState } from "react";
import { Alert, Button, Card, Checkbox, Col, Form, InputNumber, Row, Segmented, Select, Space, Switch, Table, Tag, Typography } from "antd";
import { EditOutlined } from "@ant-design/icons";
import { Input } from "antd";
import api from "../api";
import { useAuth } from "../auth";
import { PageHead } from "../components/common";
import FormModal from "../components/FormModal";
import { money, qty, useGet, useList } from "../utils";

export const CHANNELS = [
  { code: "DOOR_TO_DOOR", key: "d2d", name: "Door to door", color: "teal" },
  { code: "WHOLESALE", key: "wholesale", name: "Wholesale", color: "gold" },
  { code: "ONLINE", key: "online", name: "Online", color: "blue" },
];
export const channelName = (code) => CHANNELS.find((c) => c.code === code)?.name || code;
export const ChannelTag = ({ value }) => {
  const c = CHANNELS.find((x) => x.code === value);
  return <Tag color={c?.color}>{c?.name || value}</Tag>;
};

function ChannelRules({ canEdit }) {
  const { data: channels, reload } = useGet("/channels");
  const [edit, setEdit] = useState(null);
  return (
    <>
      <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
        {(channels || []).map((c) => (
          <Col xs={24} md={8} key={c.code}>
            <Card size="small" title={<><ChannelTag value={c.code} /> {!c.is_active && <Tag>Switched off</Tag>}</>}
                  extra={canEdit && <a onClick={() => setEdit(c)}><EditOutlined /> Edit</a>}>
              <div>Minimum bill: <b>{+c.min_order_value ? money(c.min_order_value) : "none"}</b></div>
              <div>Udhar (credit): <b>{c.allow_udhar ? "allowed" : "not allowed — paid in full"}</b></div>
            </Card>
          </Col>
        ))}
      </Row>
      <FormModal open={!!edit} title={`${edit ? channelName(edit.code) : ""} — channel rules`} width={420} onClose={() => setEdit(null)} onSaved={reload}
                 initialValues={edit ? { min_order_value: +edit.min_order_value, allow_udhar: edit.allow_udhar, is_active: edit.is_active } : undefined}
                 onSubmit={(v) => api.put(`/channels/${edit.code}`, v)}>
        <Form.Item name="min_order_value" label="Minimum bill value ₹ (0 = none)"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item>
        <Form.Item name="allow_udhar" label="Allow credit (udhar)" valuePropName="checked"><Switch /></Form.Item>
        <Form.Item name="is_active" label="Channel is on" valuePropName="checked" extra="Door to door can't be switched off."><Switch disabled={edit?.code === "DOOR_TO_DOOR"} /></Form.Item>
      </FormModal>
    </>
  );
}

function RateCell({ rate, moq, cost }) {
  if (!rate) return <span className="muted">not set</span>;
  const margin = +cost > 0 ? ((+rate - +cost) / +rate) * 100 : null;
  return (
    <div>
      <b>{money(rate)}</b> <span className="muted">· MOQ {qty(moq)}</span>
      {margin !== null && <div style={{ fontSize: 12, color: margin < 0 ? "#dc2626" : "#15803d" }}>{margin.toFixed(1)}% margin</div>}
    </div>
  );
}

export default function ChannelRates() {
  const { can } = useAuth();
  const canEdit = can("rates", "edit");
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState();
  const [missing, setMissing] = useState(false);
  const [edit, setEdit] = useState(null);
  const { rows, loading, reload, pagination } = useList("/channel-rates", { search: search || undefined, kind, missing: missing || undefined });
  const cost = (r) => (+r.master_cost > 0 ? r.master_cost : r.rate_card_cost);

  const initial = (r) => Object.fromEntries(CHANNELS.flatMap((c) => [[`${c.key}_rate`, r[`${c.key}_rate`] ? +r[`${c.key}_rate`] : undefined], [`${c.key}_moq`, r[`${c.key}_moq`] ? +r[`${c.key}_moq`] : 1]]));
  const toBody = (v) => Object.fromEntries(CHANNELS.map((c) => [c.code, v[`${c.key}_rate`] ? { sell_rate: v[`${c.key}_rate`], min_qty: v[`${c.key}_moq`] || 1 } : null]));

  return (
    <>
      <PageHead title="Channel rates & MOQ">
        <Input.Search placeholder="Product or SKU" allowClear onSearch={setSearch} style={{ width: 220 }} />
        <Segmented value={kind || "ALL"} onChange={(v) => setKind(v === "ALL" ? undefined : v)}
                   options={[{ value: "ALL", label: "All" }, { value: "BULK", label: "Bulk (kg)" }, { value: "PACK", label: "Packs" }]} />
        <Checkbox checked={missing} onChange={(e) => setMissing(e.target.checked)}>Only products with a missing rate</Checkbox>
      </PageHead>
      <Typography.Paragraph type="secondary">
        The same product sells at a different rate and a different minimum order quantity (MOQ) in each channel.
        <b> Door to door</b>: the area's own Stock price wins, this rate is the default given to an area when stock is dispatched.
        <b> Wholesale</b> and <b>Online</b> bill at the rate set here; an order below the MOQ or the channel's minimum bill value is refused.
        Margin is shown against the product's current cost (master stock average, or the rate card).
      </Typography.Paragraph>
      <ChannelRules canEdit={canEdit} />
      <Table rowKey="product_id" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 1000 }}
             columns={[
               { title: "Product", dataIndex: "product_name", render: (v, r) => <>{v}<div><Tag>{r.sku}</Tag><span className="muted">per {r.unit_symbol}</span></div></> },
               { title: "Cost", align: "right", render: (_, r) => (+cost(r) ? money(cost(r)) : <span className="muted">—</span>) },
               ...CHANNELS.map((c) => ({ title: c.name, render: (_, r) => <RateCell rate={r[`${c.key}_rate`]} moq={r[`${c.key}_moq`]} cost={cost(r)} /> })),
               { title: "", width: 70, render: (_, r) => canEdit && <a onClick={() => setEdit(r)}>Edit</a> },
             ]} />
      <FormModal open={!!edit} width={620} title={edit ? `Rates — ${edit.product_name}` : ""} onClose={() => setEdit(null)} onSaved={reload}
                 initialValues={edit ? initial(edit) : undefined}
                 onSubmit={(v) => api.put(`/channel-rates/${edit.product_id}`, toBody(v))}>
        <Alert type="info" showIcon style={{ marginBottom: 12 }}
               message={`Unit: ${edit?.unit_symbol}. MOQ is the smallest quantity of this product one bill can have. Leave a rate empty to stop selling it in that channel.`} />
        {CHANNELS.map((c) => (
          <Row gutter={12} key={c.code} align="middle">
            <Col span={7}><ChannelTag value={c.code} /></Col>
            <Col span={9}><Form.Item name={`${c.key}_rate`} label="Rate ₹"><InputNumber min={0.01} precision={2} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={8}><Form.Item name={`${c.key}_moq`} label={`MOQ (${edit?.unit_symbol})`}><InputNumber min={0.001} precision={3} style={{ width: "100%" }} /></Form.Item></Col>
          </Row>
        ))}
      </FormModal>
    </>
  );
}
