import { useState } from "react";
import { Button, Checkbox, Col, Descriptions, Drawer, Form, Input, InputNumber, Popconfirm, Row, Select, Switch, Table, Tag } from "antd";
import { PlusOutlined } from "@ant-design/icons";
import api from "../api";
import { useAuth } from "../auth";
import { AreaSelect, PageHead } from "../components/common";
import FormModal from "../components/FormModal";
import { dmy, money, save, useGet, useList } from "../utils";

const TYPES = [{ value: "RETAIL", label: "Retail" }, { value: "WHOLESALE", label: "Wholesale" }];

export function LedgerDrawer({ customerId, onClose }) {
  const { data, loading } = useGet(customerId ? `/customers/${customerId}/ledger` : null, {}, [customerId]);
  const c = data?.customer;
  return (
    <Drawer open={!!customerId} onClose={onClose} width={760} title={c ? `Udhar ledger — ${c.name}` : "Ledger"}>
      {c && (
        <Descriptions size="small" column={2} bordered style={{ marginBottom: 16 }}
                      items={[{ label: "Phone", children: c.phone }, { label: "Area", children: c.area_name },
                              { label: "Credit limit", children: +c.credit_limit ? money(c.credit_limit) : "No limit" },
                              { label: "Balance (udhar)", children: <b style={{ color: +data.balance > 0 ? "#dc2626" : undefined }}>{money(data.balance)}</b> }]} />
      )}
      <Table rowKey={(r, i) => i} size="small" loading={loading} dataSource={data?.entries || []} pagination={{ pageSize: 50 }}
             columns={[
               { title: "Date", dataIndex: "entry_date", render: dmy, width: 100 },
               { title: "Type", dataIndex: "entry_type", render: (v) => <Tag>{v}</Tag> },
               { title: "Details", dataIndex: "narration" },
               { title: "Debit (+udhar)", dataIndex: "debit", align: "right", render: (v) => (+v ? money(v) : "") },
               { title: "Credit (−udhar)", dataIndex: "credit", align: "right", render: (v) => (+v ? money(v) : "") },
               { title: "Balance", dataIndex: "balance", align: "right", render: money },
             ]} />
    </Drawer>
  );
}

export default function Customers() {
  const { can, areaParam } = useAuth();
  const [search, setSearch] = useState("");
  const [withUdhar, setWithUdhar] = useState(false);
  const [type, setType] = useState();
  const [edit, setEdit] = useState(null);
  const [ledger, setLedger] = useState(null);
  const { rows, loading, reload, pagination } = useList("/customers", { ...areaParam, search: search || undefined, with_udhar: withUdhar || undefined, type });

  return (
    <>
      <PageHead title="Customers">
        <Input.Search placeholder="Name or phone" allowClear onSearch={setSearch} style={{ width: 220 }} />
        <Select allowClear placeholder="Type" style={{ width: 130 }} value={type} onChange={setType} options={TYPES} />
        <Checkbox checked={withUdhar} onChange={(e) => setWithUdhar(e.target.checked)}>Only with udhar</Checkbox>
        {can("masters", "create") && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEdit({})}>New customer</Button>}
      </PageHead>
      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 900 }}
             columns={[
               { title: "Customer", dataIndex: "name", render: (v, r) => <>{v} {r.customer_type === "WHOLESALE" && <Tag color="gold">Wholesale</Tag>}</> },
               { title: "Phone", dataIndex: "phone" },
               { title: "Area", dataIndex: "area_name" },
               { title: "Address", dataIndex: "address", ellipsis: true },
               { title: "Credit limit", dataIndex: "credit_limit", align: "right", render: (v) => (+v ? money(v) : <span className="muted">No limit</span>) },
               { title: "Udhar balance", dataIndex: "balance", align: "right",
                 render: (v, r) => <span style={{ color: +v > 0 ? (+r.credit_limit && +v > +r.credit_limit ? "#dc2626" : "#b45309") : undefined, fontWeight: 500 }}>{money(v)}</span> },
               { title: "", width: 190, render: (_, r) => (
                 <>
                   <a onClick={() => setLedger(r.id)}>Ledger</a>
                   {can("masters", "edit") && <> · <a onClick={() => setEdit(r)}>Edit</a></>}
                   {can("masters", "delete") && (
                     <Popconfirm title="Delete this customer? (Only possible if they have no bills, payments or opening udhar.)"
                                 onConfirm={async () => (await save(() => api.delete(`/customers/${r.id}`), "Customer deleted")) && reload()}>
                       {" · "}<a style={{ color: "#dc2626" }}>Delete</a>
                     </Popconfirm>
                   )}
                 </>
               ) },
             ]} />
      <FormModal open={!!edit} title={edit?.id ? "Edit customer" : "New customer"} onClose={() => setEdit(null)} onSaved={reload}
                 initialValues={edit?.id ? { ...edit, credit_limit: +edit.credit_limit, opening_balance: +edit.opening_balance }
                                         : { is_active: true, customer_type: "RETAIL", credit_limit: 0, opening_balance: 0, area_id: areaParam.area ? +areaParam.area : undefined }}
                 onSubmit={(v) => (edit?.id ? api.put(`/customers/${edit.id}`, { ...v, opening_balance: edit.opening_balance }) : api.post("/customers", v))}>
        <Row gutter={12}>
          <Col span={12}><Form.Item name="name" label="Name / shop" rules={[{ required: true }]}><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="phone" label="Phone" rules={[{ required: true }, { pattern: /^[0-9+\- ]{6,15}$/, message: "Invalid phone" }]}><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="area_id" label="Area" rules={[{ required: true }]}><AreaSelect /></Form.Item></Col>
          <Col span={12}><Form.Item name="customer_type" label="Customer type" extra="Wholesale = shop / trader buying in bulk"><Select options={TYPES} /></Form.Item></Col>
          <Col span={12}><Form.Item name="gstin" label="GSTIN (optional)" rules={[{ pattern: /^([0-9A-Za-z]{15})?$/, message: "15 characters" }]}><Input style={{ textTransform: "uppercase" }} /></Form.Item></Col>
          <Col span={12}>
            <Form.Item name="credit_limit" label="Udhar limit (₹, 0 = no limit)">
              <InputNumber min={0} style={{ width: "100%" }} />
            </Form.Item>
          </Col>
          <Col span={24}><Form.Item name="address" label="Address"><Input.TextArea rows={2} /></Form.Item></Col>
          {!edit?.id && (
            <Col span={12}>
              <Form.Item name="opening_balance" label="Opening udhar (₹)" extra="Old dues from before this system">
                <InputNumber min={0} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
          )}
          {edit?.id && <Col span={12}><Form.Item name="is_active" label="Active" valuePropName="checked"><Switch /></Form.Item></Col>}
        </Row>
      </FormModal>
      <LedgerDrawer customerId={ledger} onClose={() => setLedger(null)} />
    </>
  );
}
