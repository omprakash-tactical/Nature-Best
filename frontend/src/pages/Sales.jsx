import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button, DatePicker, Descriptions, Drawer, Form, Input, InputNumber, Select, Space, Table, Tabs, Tag } from "antd";
import { PlusOutlined, PrinterOutlined, RollbackOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api from "../api";
import { useAuth } from "../auth";
import { PageHead, StatusTag } from "../components/common";
import FormModal from "../components/FormModal";
import { dmy, iso, money, qty, useGet, useList } from "../utils";
import { CHANNELS, ChannelTag } from "./ChannelRates";

function SaleDrawer({ id, onClose, onChanged }) {
  const { can } = useAuth();
  const { data: s, reload } = useGet(id ? `/sales/${id}` : null, {}, [id]);
  const [ret, setRet] = useState(false);
  if (!id) return null;
  return (
    <Drawer open onClose={onClose} width={820} title={s ? `Bill ${s.invoice_number}` : "Bill"}
            extra={<Space>
              {can("sales", "create") && <Button icon={<RollbackOutlined />} onClick={() => setRet(true)}>Return items</Button>}
              <Button icon={<PrinterOutlined />} onClick={() => window.open(`/sales/${id}/print`, "_blank")}>Print</Button>
            </Space>}>
      {s && (
        <>
          <Descriptions bordered size="small" column={2} items={[
            { label: "Date", children: dmy(s.sale_date) }, { label: "Area", children: s.area_name },
            { label: "Channel", children: <><ChannelTag value={s.channel} />{s.from_master && <Tag color="purple">from master stock</Tag>}</> },
            { label: "Order ref.", children: s.order_ref || "—" },
            { label: "Customer", children: s.customer_name }, { label: "Salesperson", children: s.salesperson_name },
            { label: "Payment", children: <StatusTag value={s.payment_mode} /> },
            { label: "Total", children: <b>{money(s.grand_total)}</b> },
            { label: "Received", children: money(s.amount_paid) }, { label: "Udhar", children: money(s.udhar_amount) },
            ...(s.customer_id ? [{ label: "Customer's udhar now", children: money(s.customer_balance), span: 2 }] : []),
          ]} />
          <Table style={{ marginTop: 16 }} rowKey="id" size="small" pagination={false} dataSource={s.items}
                 columns={[
                   { title: "Product", dataIndex: "product_name" },
                   { title: "Qty", dataIndex: "quantity", align: "right", render: (v, r) => `${qty(v)} ${r.unit}` },
                   { title: "Rate", dataIndex: "selling_rate", align: "right", render: money },
                   { title: "Discount", dataIndex: "discount", align: "right", render: money },
                   { title: "Amount", dataIndex: "line_total", align: "right", render: money },
                   { title: "Returnable", dataIndex: "returnable_qty", align: "right", render: qty },
                 ]} />
        </>
      )}
      <FormModal open={ret} title="Sales return" onClose={() => setRet(false)} onSaved={() => { reload(); onChanged(); }}
                 initialValues={{ return_date: dayjs(), items: (s?.items || []).filter((i) => +i.returnable_qty > 0).map((i) => ({ sale_item_id: i.id, quantity: 0 })) }}
                 onSubmit={(v) => api.post("/sale-returns", {
                   sale_id: id, return_date: iso(v.return_date), reason: v.reason,
                   refund_paid: v.refund_paid ?? null,
                   items: v.items.filter((i) => +i.quantity > 0),
                 })}>
        <Form.List name="items">
          {(fields) => fields.map((f) => {
            const item = (s?.items || []).filter((i) => +i.returnable_qty > 0)[f.name];
            return (
              <Space key={f.key} style={{ display: "flex" }}>
                <Form.Item name={[f.name, "sale_item_id"]} hidden><Input /></Form.Item>
                <span style={{ width: 260, display: "inline-block" }}>{item?.product_name} <span className="muted">(max {qty(item?.returnable_qty)})</span></span>
                <Form.Item name={[f.name, "quantity"]}><InputNumber min={0} max={+item?.returnable_qty} /></Form.Item>
              </Space>
            );
          })}
        </Form.List>
        <Form.Item name="return_date" label="Date"><DatePicker format="DD-MM-YYYY" /></Form.Item>
        <Form.Item name="reason" label="Reason" rules={[{ required: true }]}><Input /></Form.Item>
        {s?.customer_id && (
          <Form.Item name="refund_paid" label="Cash refunded now ₹ (rest reduces udhar)" extra="Leave empty to adjust everything against udhar">
            <InputNumber min={0} style={{ width: 200 }} />
          </Form.Item>
        )}
      </FormModal>
    </Drawer>
  );
}

function SalesList() {
  const { areaParam } = useAuth();
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState();
  const [channel, setChannel] = useState();
  const [dates, setDates] = useState(null);
  const [view, setView] = useState(null);
  const { rows, loading, reload, pagination } = useList("/sales", {
    ...areaParam, search: search || undefined, payment_mode: mode, channel, date_from: iso(dates?.[0]), date_to: iso(dates?.[1]),
  });
  return (
    <>
      <div className="toolbar">
        <Input.Search placeholder="Bill no., customer, phone" allowClear onSearch={setSearch} style={{ width: 240 }} />
        <DatePicker.RangePicker format="DD-MM-YYYY" value={dates} onChange={setDates} />
        <Select allowClear placeholder="Channel" style={{ width: 150 }} value={channel} onChange={setChannel}
                options={CHANNELS.map((c) => ({ value: c.code, label: c.name }))} />
        <Select allowClear placeholder="Payment" style={{ width: 130 }} value={mode} onChange={setMode}
                options={["CASH", "UPI", "BANK", "UDHAR", "MIXED"].map((m) => ({ value: m, label: m }))} />
      </div>
      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 900 }}
             onRow={(r) => ({ onClick: () => setView(r.id), style: { cursor: "pointer" } })}
             columns={[
               { title: "Bill no.", dataIndex: "invoice_number" },
               { title: "Date", dataIndex: "sale_date", render: dmy },
               { title: "Channel", dataIndex: "channel", render: (v) => <ChannelTag value={v} /> },
               { title: "Area", dataIndex: "area_name" },
               { title: "Customer", dataIndex: "customer_name" },
               { title: "Salesperson", dataIndex: "salesperson_name" },
               { title: "Payment", dataIndex: "payment_mode", render: (v) => <StatusTag value={v} /> },
               { title: "Total", dataIndex: "grand_total", align: "right", render: money },
               { title: "Udhar", dataIndex: "udhar_amount", align: "right", render: (v) => (+v ? <span style={{ color: "#b45309" }}>{money(v)}</span> : "") },
             ]} />
      <SaleDrawer id={view} onClose={() => setView(null)} onChanged={reload} />
    </>
  );
}

function Returns() {
  const { areaParam } = useAuth();
  const { rows, loading, pagination } = useList("/sale-returns", areaParam);
  return (
    <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination}
           columns={[
             { title: "Date", dataIndex: "return_date", render: dmy },
             { title: "Bill", dataIndex: "invoice_number" },
             { title: "Customer", dataIndex: "customer_name" },
             { title: "Reason", dataIndex: "reason" },
             { title: "Value", dataIndex: "total_amount", align: "right", render: money },
             { title: "Cash refunded", dataIndex: "refund_paid", align: "right", render: money },
           ]} />
  );
}

export default function Sales() {
  const { can } = useAuth();
  const nav = useNavigate();
  return (
    <>
      <PageHead title="Sales">
        {can("sales", "create") && <Button type="primary" icon={<PlusOutlined />} onClick={() => nav("/sales/new")}>New sale</Button>}
      </PageHead>
      <Tabs items={[{ key: "s", label: "Bills", children: <SalesList /> }, { key: "r", label: "Returns", children: <Returns /> }]} />
    </>
  );
}
