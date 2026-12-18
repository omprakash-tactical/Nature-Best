import { useState } from "react";
import { useParams } from "react-router-dom";
import { Alert, App, Button, Card, Col, Descriptions, Form, Input, InputNumber, Popconfirm, Row, Select, Space, Table, Tag } from "antd";
import { LockOutlined, UnlockOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api from "../api";
import { useAuth } from "../auth";
import { CustomerSelect, PageHead, StatusTag } from "../components/common";
import FormModal from "../components/FormModal";
import { money, qty, save, useGet } from "../utils";

const REASONS = ["SHORTAGE", "EXCESS", "DAMAGE", "WRITE_OFF", "ROUNDING", "OTHER"];

export default function SettlementDetail() {
  const { id } = useParams();
  const { can, isAdmin } = useAuth();
  const { modal } = App.useApp();
  const { data: s, loading, reload } = useGet(`/settlements/${id}`);
  const [counts, setCounts] = useState({});
  const [adj, setAdj] = useState(false);
  const [cash, setCash] = useState(null);
  if (!s) return <Card loading />;

  const draft = s.status === "DRAFT";
  const editable = draft && can("settlements", "edit");
  const act = async (action, body = {}) => { if (await save(() => api.post(`/settlements/${id}/${action}`, body), "Done")) reload(); };

  const saveCounts = async () => {
    const rows = Object.entries(counts).map(([cid, q]) => ({ id: +cid, actual_qty: q }));
    if (rows.length && (await save(() => api.post(`/settlements/${id}/stock-counts`, rows), "Stock count saved"))) { setCounts({}); reload(); }
  };
  const saveCash = async () => {
    if (cash === null) return;
    if (await save(() => api.put(`/settlements/${id}`, { actual_cash: cash }), "Cash saved")) { setCash(null); reload(); }
  };

  const totalGap = +s.cash_difference + +s.stock_difference_value;

  return (
    <>
      <PageHead title={`Settlement — ${s.area_name}, ${dayjs(s.period).format("MMMM YYYY")}${s.user_name ? ` · ${s.user_name}` : ""}`}>
        <StatusTag value={s.status} />
        {s.is_locked && <Tag icon={<LockOutlined />} color="purple">Month locked</Tag>}
        {draft && can("settlements", "edit") && <Button onClick={() => act("recalculate")}>Recalculate</Button>}
        {draft && can("settlements", "create", "edit") && (
          <Popconfirm title="Submit for approval? You can't edit it after this." onConfirm={() => act("submit")}>
            <Button type="primary">Submit</Button>
          </Popconfirm>
        )}
        {s.status === "SUBMITTED" && can("settlements", "approve") && (
          <Popconfirm title="Approve? Stock differences and write-offs will be posted and the month locked." onConfirm={() => act("approve")}>
            <Button type="primary">Approve & lock month</Button>
          </Popconfirm>
        )}
        {isAdmin && s.status === "APPROVED" && !s.user_name && (s.is_locked ? (
          <Button icon={<UnlockOutlined />} onClick={() => {
            let reason = "";
            modal.confirm({ title: "Unlock this month?", okText: "Unlock",
                            content: <Input.TextArea placeholder="Reason (required)" onChange={(e) => (reason = e.target.value)} />,
                            onOk: () => act("unlock", { reason }) });
          }}>Unlock</Button>
        ) : <Button icon={<LockOutlined />} onClick={() => act("relock")}>Lock again</Button>)}
      </PageHead>

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={12}>
          <Card size="small" title="Cash" loading={loading}>
            <Descriptions column={1} size="small" bordered items={[
              { label: "Total sales", children: money(s.total_sales) },
              { label: "Cash received on bills", children: money(s.cash_collected) },
              { label: "Udhar given", children: money(s.udhar_given) },
              { label: "Udhar collected in cash", children: money(s.udhar_collected) },
              { label: "Refunds paid", children: money(s.refunds_paid) },
              { label: <b>Expected cash</b>, children: <b>{money(s.expected_cash)}</b> },
              { label: "UPI / bank received (not in the cash box)", children: <span className="muted">{money(s.digital_collected)}</span> },
              { label: "Actual cash received", children: editable ? (
                <Space><InputNumber min={0} defaultValue={+s.actual_cash} onChange={setCash} style={{ width: 160 }} />
                  <Button size="small" onClick={saveCash} disabled={cash === null}>Save</Button></Space>
              ) : money(s.actual_cash) },
              { label: "Difference", children: <b style={{ color: +s.cash_difference < 0 ? "#dc2626" : undefined }}>{money(s.cash_difference)}</b> },
            ]} />
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card size="small" title="Gap adjustments" loading={loading}
                extra={editable && <Button size="small" onClick={() => setAdj(true)}>Add adjustment</Button>}>
            <Table rowKey="id" size="small" pagination={false} dataSource={s.adjustments}
                   locale={{ emptyText: "No adjustments" }}
                   columns={[
                     { title: "Reason", dataIndex: "reason", render: (v) => <Tag>{v.replace("_", " ")}</Tag> },
                     { title: "Note", dataIndex: "note", render: (v, r) => <>{v}{r.customer_name && <div className="muted">{r.customer_name}</div>}</> },
                     { title: "Amount", dataIndex: "amount", align: "right", render: (v) => <span style={{ color: +v < 0 ? "#dc2626" : "#15803d" }}>{money(v)}</span> },
                     ...(editable ? [{ width: 40, render: (_, r) => (
                       <a onClick={async () => (await save(() => api.delete(`/settlements/${id}/adjustments`, { data: { id: r.id } }), "Removed")) && reload()}>✕</a>
                     ) }] : []),
                   ]} />
            <Alert style={{ marginTop: 12 }} type={Math.abs(totalGap) < 1 ? "success" : "warning"} showIcon
                   message={`Cash difference ${money(s.cash_difference)} · stock count difference ${money(s.stock_difference_value)} · adjustments recorded ${money(s.adjustments_total)}`} />
          </Card>
        </Col>
      </Row>

      {!s.user_name && (
        <Card size="small" title="Physical stock count (closing stock at month end)" style={{ marginTop: 16 }} loading={loading}
              extra={editable && <Button type="primary" size="small" onClick={saveCounts} disabled={!Object.keys(counts).length}>Save counts</Button>}>
          <Table rowKey="id" size="small" dataSource={s.stock_counts} pagination={{ pageSize: 50 }}
                 columns={[
                   { title: "Product", dataIndex: "product_name" },
                   { title: "Expected", dataIndex: "expected_qty", align: "right", render: qty },
                   { title: "Counted", dataIndex: "actual_qty", align: "right", render: (v, r) => editable ? (
                     <InputNumber min={0} size="small" defaultValue={+v} onChange={(q) => setCounts((c) => ({ ...c, [r.id]: q ?? 0 }))} />
                   ) : qty(v) },
                   { title: "Difference", dataIndex: "difference", align: "right",
                     render: (v) => <span style={{ color: +v < 0 ? "#dc2626" : +v > 0 ? "#15803d" : undefined }}>{qty(v)}</span> },
                   { title: "Value", dataIndex: "difference_value", align: "right", render: (v) => (+v ? money(v) : "") },
                 ]} />
          <div className="muted" style={{ fontSize: 12 }}>On approval, differences are posted to stock as settlement corrections dated the last day of the month.</div>
        </Card>
      )}

      <FormModal open={adj} title="Add gap adjustment" onClose={() => setAdj(false)} onSaved={reload}
                 initialValues={{ reason: "SHORTAGE" }}
                 onSubmit={(v) => api.post(`/settlements/${id}/adjustments`, v)}>
        {(form) => (
          <>
            <Form.Item name="reason" label="Reason"><Select options={REASONS.map((r) => ({ value: r, label: r.replace("_", " ") }))} /></Form.Item>
            <Form.Item noStyle shouldUpdate>
              {() => form.getFieldValue("reason") === "WRITE_OFF" && (
                <Form.Item name="customer_id" label="Customer whose udhar is written off" rules={[{ required: true }]}>
                  <CustomerSelect areaId={s.area_id} />
                </Form.Item>
              )}
            </Form.Item>
            <Form.Item name="amount" label="Amount ₹ (negative = loss, positive = gain)" rules={[{ required: true }]}
                       extra="Write-offs are always recorded as a loss.">
              <InputNumber style={{ width: 200 }} />
            </Form.Item>
            <Form.Item name="note" label="Note" rules={[{ required: true }]}><Input /></Form.Item>
          </>
        )}
      </FormModal>
    </>
  );
}
