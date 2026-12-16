import { useState } from "react";
import { Alert, Button, Card, Col, DatePicker, Form, InputNumber, Input, Modal, Popconfirm, Row, Select, Space, Table, Tag, Typography, message } from "antd";
import dayjs from "dayjs";
import api from "../api";
import { useAuth } from "../auth";
import { PageHead } from "../components/common";
import FormModal from "../components/FormModal";
import { dmy, iso, money, save, useGet, useList } from "../utils";

const MODES = ["BANK", "UPI", "CASH"].map((m) => ({ value: m, label: m }));
const Stat = ({ label, value, color, id }) => (
  <Card size="small"><Typography.Text type="secondary">{label}</Typography.Text>
    <div style={{ fontSize: 22, fontWeight: 600, color }} data-testid={id}>{value}</div></Card>
);

export default function Payroll() {
  const { can } = useAuth();
  const [month, setMonth] = useState(dayjs().startOf("month"));
  const [status, setStatus] = useState();
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState(null);      // row being edited (bonus / deduction)
  const [pay, setPay] = useState(null);        // row | "all" while the pay dialog is open
  const params = { period: iso(month), status, search: search || undefined };
  const { rows, loading, reload, pagination } = useList("/payroll", params);
  const { data: t, reload: reloadTotals } = useGet("/payroll/totals", { period: iso(month) });
  const [payForm] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const done = () => { reload(); reloadTotals(); };

  const generate = async () => {
    const r = await save(() => api.post("/payroll/generate", { period: iso(month) }), null);
    if (r) { message.success(r.added ? `${r.added} salary row(s) prepared` : "Payroll is already prepared for this month"); done(); }
  };
  const doPay = async () => {
    const v = await payForm.validateFields();
    const body = { paid_on: iso(v.paid_on), payment_mode: v.payment_mode };
    setBusy(true);
    const r = pay === "all" ? await save(() => api.post("/payroll/pay-all", { ...body, period: iso(month) }), "Salaries paid")
                            : await save(() => api.post(`/payroll/${pay.id}/pay`, body), "Salary paid");
    setBusy(false);
    if (r) { setPay(null); done(); }
  };

  return (
    <>
      <PageHead title="Payroll">
        <DatePicker picker="month" allowClear={false} format="MMM YYYY" value={month} onChange={(m) => setMonth(m.startOf("month"))}
                    disabledDate={(d) => d.isAfter(dayjs(), "month")} />
        <Select allowClear placeholder="Status" style={{ width: 130 }} value={status} onChange={setStatus}
                options={[{ value: "PENDING", label: "Pending" }, { value: "PAID", label: "Paid" }]} />
        <Input.Search placeholder="Employee" allowClear onSearch={setSearch} style={{ width: 180 }} />
        {can("payroll", "create") && <Button onClick={generate}>Prepare payroll</Button>}
        {can("payroll", "edit") && <Button type="primary" disabled={!+t?.pending} onClick={() => setPay("all")}>Pay all pending</Button>}
      </PageHead>
      <Typography.Paragraph type="secondary">
        Salaries come from each user's monthly salary (Users page). Prepare the month, adjust bonus / deductions, then pay.
        Every payment is recorded automatically in Expenses.
      </Typography.Paragraph>

      <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
        <Col xs={12} md={6}><Stat label="Employees" value={t?.employees ?? 0} id="pr-employees" /></Col>
        <Col xs={12} md={6}><Stat label="Total net pay" value={money(t?.net_pay ?? 0)} id="pr-net" /></Col>
        <Col xs={12} md={6}><Stat label="Paid" value={money(t?.paid ?? 0)} color="#15803d" id="pr-paid" /></Col>
        <Col xs={12} md={6}><Stat label="Pending" value={money(t?.pending ?? 0)} color={+t?.pending ? "#d97706" : undefined} id="pr-pending" /></Col>
      </Row>
      {!loading && !t?.employees && can("payroll", "create") && (
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message={`No payroll for ${month.format("MMMM YYYY")} yet`}
               description="Click “Prepare payroll” to create a row for every active employee that has a monthly salary." />
      )}

      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 950 }}
             columns={[
               { title: "Employee", width: 250, render: (_, r) => <span style={{ whiteSpace: "nowrap" }}>{r.full_name} <Tag>{r.username}</Tag></span> },
               { title: "Role", dataIndex: "role_name" },
               { title: "Areas", dataIndex: "area_codes", ellipsis: true, width: 160 },
               { title: "Salary", dataIndex: "base_salary", align: "right", render: money },
               { title: "Bonus", dataIndex: "bonus", align: "right", render: money },
               { title: "Deduction", dataIndex: "deduction", align: "right", render: money },
               { title: "Net pay", dataIndex: "net_pay", align: "right", render: (v) => <b>{money(v)}</b> },
               { title: "Status", dataIndex: "status", render: (v, r) => (v === "PAID" ? <Tag color="green">Paid {dmy(r.paid_on)} · {r.payment_mode}</Tag> : <Tag color="gold">Pending</Tag>) },
               { title: "", width: 170, render: (_, r) => r.status === "PENDING" && (
                 <Space>
                   {can("payroll", "edit") && <a onClick={() => setEdit(r)}>Edit</a>}
                   {can("payroll", "edit") && <a onClick={() => setPay(r)}>Pay</a>}
                   {can("payroll", "delete") && (
                     <Popconfirm title="Remove this salary row?" onConfirm={async () => (await save(() => api.delete(`/payroll/${r.id}`), "Removed")) && done()}>
                       <a style={{ color: "#dc2626" }}>Remove</a>
                     </Popconfirm>
                   )}
                 </Space>
               ) },
             ]} />

      <FormModal open={!!edit} title={edit ? `Adjust salary — ${edit.full_name}` : ""} onClose={() => setEdit(null)} onSaved={done}
                 initialValues={edit ? { bonus: +edit.bonus, deduction: +edit.deduction, notes: edit.notes } : undefined}
                 onSubmit={(v) => api.put(`/payroll/${edit.id}`, v)}>
        {(form) => (
          <Row gutter={12}>
            <Col span={24}><Typography.Paragraph>Monthly salary: <b>{money(edit?.base_salary)}</b></Typography.Paragraph></Col>
            <Col span={12}><Form.Item name="bonus" label="Bonus (₹)"><InputNumber min={0} precision={2} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="deduction" label="Deduction (₹) — advance, leave cut"><InputNumber min={0} precision={2} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={24}>
              <Form.Item noStyle shouldUpdate>{() => (
                <Typography.Paragraph>Net pay: <b>{money(+edit?.base_salary + (+form.getFieldValue("bonus") || 0) - (+form.getFieldValue("deduction") || 0))}</b></Typography.Paragraph>
              )}</Form.Item>
            </Col>
            <Col span={24}><Form.Item name="notes" label="Notes"><Input.TextArea rows={2} /></Form.Item></Col>
          </Row>
        )}
      </FormModal>

      <Modal open={!!pay} title={pay === "all" ? `Pay all pending — ${month.format("MMM YYYY")}` : `Pay salary — ${pay?.full_name}`}
             onCancel={() => setPay(null)} onOk={doPay} confirmLoading={busy} okText="Pay" destroyOnHidden afterOpenChange={(o) => o && payForm.setFieldsValue({ paid_on: dayjs(), payment_mode: "BANK" })}>
        <Form form={payForm} layout="vertical" preserve={false} initialValues={{ paid_on: dayjs(), payment_mode: "BANK" }}>
          <Typography.Paragraph>
            {pay === "all" ? <>Total: <b>{money(t?.pending)}</b></> : <>Net pay: <b>{money(pay?.net_pay)}</b></>}
          </Typography.Paragraph>
          <Form.Item name="paid_on" label="Paid on" rules={[{ required: true }]}>
            <DatePicker format="DD-MM-YYYY" style={{ width: "100%" }} disabledDate={(d) => d.isAfter(dayjs(), "day")} />
          </Form.Item>
          <Form.Item name="payment_mode" label="Paid by"><Select options={MODES} /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
