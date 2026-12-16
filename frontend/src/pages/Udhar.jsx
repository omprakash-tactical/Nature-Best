import { useState } from "react";
import { Button, Card, Col, DatePicker, Form, Input, InputNumber, Radio, Row, Statistic, Table, Tabs } from "antd";
import { WalletOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api from "../api";
import { useAuth } from "../auth";
import { CustomerSelect, PageHead } from "../components/common";
import FormModal from "../components/FormModal";
import { LedgerDrawer } from "./Customers";
import { dmy, iso, money, useGet, useList } from "../utils";

function Outstanding({ onCollect, refreshKey }) {
  const { areaParam } = useAuth();
  const { data, loading } = useGet("/udhar", areaParam, [refreshKey]);
  const [ledger, setLedger] = useState(null);
  return (
    <>
      <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
        <Col xs={24} md={6}><Card size="small"><Statistic title="Total udhar outstanding" value={money(data?.total)} /></Card></Col>
        {Object.entries(data?.by_area || {}).map(([a, v]) => (
          <Col xs={12} md={4} key={a}><Card size="small"><Statistic title={a} value={money(v)} valueStyle={{ fontSize: 18 }} /></Card></Col>
        ))}
      </Row>
      <Table rowKey="customer_id" loading={loading} dataSource={data?.customers || []} pagination={{ pageSize: 25 }} scroll={{ x: 1000 }}
             columns={[
               { title: "Customer", dataIndex: "customer" },
               { title: "Phone", dataIndex: "phone" },
               { title: "Area", dataIndex: "area_name" },
               { title: "Limit", dataIndex: "credit_limit", align: "right", render: (v) => (+v ? money(v) : "—") },
               { title: "0–30 days", dataIndex: "days_0_30", align: "right", render: money },
               { title: "31–60 days", dataIndex: "days_31_60", align: "right", render: (v) => <span style={{ color: +v ? "#b45309" : undefined }}>{money(v)}</span> },
               { title: "60+ days", dataIndex: "days_60_plus", align: "right", render: (v) => <span style={{ color: +v ? "#dc2626" : undefined, fontWeight: +v ? 600 : undefined }}>{money(v)}</span> },
               { title: "Balance", dataIndex: "balance", align: "right", render: (v) => <b>{money(v)}</b>, sorter: (a, b) => a.balance - b.balance },
               { title: "", width: 150, render: (_, r) => (
                 <><a onClick={() => onCollect(r)}>Collect</a> · <a onClick={() => setLedger(r.customer_id)}>Ledger</a></>
               ) },
             ]} />
      <LedgerDrawer customerId={ledger} onClose={() => setLedger(null)} />
    </>
  );
}

function Payments({ refreshKey }) {
  const { areaParam } = useAuth();
  const [dates, setDates] = useState(null);
  const { rows, loading, pagination } = useList("/payments", { ...areaParam, date_from: iso(dates?.[0]), date_to: iso(dates?.[1]), _r: refreshKey });
  return (
    <>
      <div className="toolbar"><DatePicker.RangePicker format="DD-MM-YYYY" value={dates} onChange={setDates} /></div>
      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination}
             columns={[
               { title: "Date", dataIndex: "payment_date", render: dmy },
               { title: "Customer", dataIndex: "customer_name" },
               { title: "Area", dataIndex: "area_name" },
               { title: "Mode", dataIndex: "mode" },
               { title: "Amount", dataIndex: "amount", align: "right", render: money },
               { title: "Collected by", dataIndex: "collected_by_name" },
               { title: "Remarks", dataIndex: "remarks" },
             ]} />
    </>
  );
}

export default function Udhar() {
  const { can } = useAuth();
  const [collect, setCollect] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const canCollect = can("udhar", "create", "collect");

  return (
    <>
      <PageHead title="Udhar (credit)">
        {canCollect && <Button type="primary" icon={<WalletOutlined />} onClick={() => setCollect({})}>Collect payment</Button>}
      </PageHead>
      <Tabs items={[
        { key: "o", label: "Outstanding & ageing", children: <Outstanding refreshKey={refreshKey} onCollect={(r) => canCollect && setCollect(r)} /> },
        { key: "p", label: "Payments received", children: <Payments refreshKey={refreshKey} /> },
      ]} />
      <FormModal open={!!collect} title="Collect udhar payment" okText="Save payment" onClose={() => setCollect(null)}
                 onSaved={() => setRefreshKey((k) => k + 1)}
                 initialValues={{ customer_id: collect?.customer_id, mode: "CASH", payment_date: dayjs(),
                                  amount: collect?.balance ? +collect.balance : undefined }}
                 onSubmit={(v) => api.post("/payments", { ...v, payment_date: iso(v.payment_date) })}>
        {collect?.customer_id ? (
          <>
            <Form.Item name="customer_id" hidden><Input /></Form.Item>
            <Form.Item label="Customer"><Input disabled value={collect.customer} /></Form.Item>
          </>
        ) : (
          <Form.Item name="customer_id" label="Customer" rules={[{ required: true }]}><CustomerSelect /></Form.Item>
        )}
        {collect?.balance && <p>Outstanding: <b>{money(collect.balance)}</b></p>}
        <Form.Item name="amount" label="Amount ₹" rules={[{ required: true }]}><InputNumber min={0.01} style={{ width: 200 }} /></Form.Item>
        <Form.Item name="mode" label="Mode">
          <Radio.Group><Radio.Button value="CASH">Cash</Radio.Button><Radio.Button value="UPI">UPI</Radio.Button><Radio.Button value="BANK">Bank</Radio.Button></Radio.Group>
        </Form.Item>
        <Form.Item name="payment_date" label="Date"><DatePicker format="DD-MM-YYYY" disabledDate={(d) => d.isAfter(dayjs(), "day")} /></Form.Item>
        <Form.Item name="remarks" label="Remarks"><Input /></Form.Item>
      </FormModal>
    </>
  );
}
