import { useState } from "react";
import { Button, Card, Col, DatePicker, Form, Input, InputNumber, Popconfirm, Row, Select, Space, Table, Tag, Typography } from "antd";
import { PlusOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api from "../api";
import { useAuth } from "../auth";
import { AreaSelect, PageHead } from "../components/common";
import FormModal from "../components/FormModal";
import { dmy, iso, money, money0, save, useGet, useList } from "../utils";

export const CATEGORIES = {
  SALARY: "Salary", RENT: "Rent", ELECTRICITY: "Electricity", FUEL: "Fuel", TRANSPORT: "Transport", PACKING: "Packing material",
  MARKETING: "Marketing", REPAIR: "Repair & maintenance", INTERNET_PHONE: "Internet & phone", OFFICE: "Office supplies",
  TEA_FOOD: "Tea & food", LICENCE_TAX: "Licence & tax", OTHER: "Other", LABOUR: "Labour (packing)",
};
const MODES = ["CASH", "UPI", "BANK"].map((m) => ({ value: m, label: m }));
const catOptions = (skipSalary) => Object.entries(CATEGORIES).filter(([k]) => !(skipSalary && k === "SALARY")).map(([value, label]) => ({ value, label }));

export default function Expenses() {
  const { can, areaParam, user } = useAuth();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState();
  const [dates, setDates] = useState([dayjs().startOf("month"), dayjs()]);
  const [edit, setEdit] = useState(null); // null | {} (new) | row
  const params = { search: search || undefined, category, ...areaParam,
                   date_from: dates?.[0] && iso(dates[0]), date_to: dates?.[1] && iso(dates[1]) };
  const { rows, loading, reload, pagination } = useList("/expenses", params);
  const { data: sum, reload: reloadSum } = useGet("/expenses/summary", params);
  const done = () => { reload(); reloadSum(); };
  const isAdmin = user?.role_code === "ADMIN";

  const submit = (v) => {
    const body = { ...v, expense_date: iso(v.expense_date), area_id: v.area_id ?? null };
    return edit?.id ? api.put(`/expenses/${edit.id}`, body) : api.post("/expenses", body);
  };

  return (
    <>
      <PageHead title="Expenses">
        <DatePicker.RangePicker format="DD-MM-YYYY" value={dates} onChange={setDates} />
        <Select allowClear placeholder="Category" style={{ width: 190 }} value={category} onChange={setCategory} options={catOptions(false)} />
        <Input.Search placeholder="Paid to / notes" allowClear onSearch={setSearch} style={{ width: 200 }} />
        {can("expenses", "create") && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEdit({})}>New expense</Button>}
      </PageHead>

      <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
        <Col xs={24} md={6}>
          <Card size="small"><Typography.Text type="secondary">Total expenses</Typography.Text>
            <div style={{ fontSize: 24, fontWeight: 600 }} data-testid="exp-total">{money(sum?.total ?? 0)}</div></Card>
        </Col>
        <Col xs={24} md={18}>
          <Card size="small" style={{ minHeight: 84 }}>
            <Space size={[6, 6]} wrap>
              {(sum?.by_category || []).map((c) => (
                <Tag key={c.category} color={c.category === "SALARY" ? "purple" : "default"} style={{ fontSize: 13, padding: "2px 8px" }}>
                  {CATEGORIES[c.category]}: <b>{money0(c.total)}</b>
                </Tag>
              ))}
              {!sum?.by_category?.length && <Typography.Text type="secondary">No expenses in this period.</Typography.Text>}
            </Space>
          </Card>
        </Col>
      </Row>

      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 900 }}
             columns={[
               { title: "Date", dataIndex: "expense_date", width: 110, render: dmy },
               { title: "Category", dataIndex: "category", render: (v) => <Tag color={v === "SALARY" ? "purple" : "default"}>{CATEGORIES[v]}</Tag> },
               { title: "Amount", dataIndex: "amount", align: "right", render: (v, r) => (
                 <>{money(v)}{+r.allocated_amount > 0 && <div><Tag color="green" style={{ marginRight: 0 }}>{money(r.allocated_amount)} in product cost</Tag></div>}</>
               ) },
               { title: "Area", render: (_, r) => r.area_code || <Tag>Head office</Tag> },
               { title: "Paid to", dataIndex: "paid_to" },
               { title: "Mode", dataIndex: "payment_mode", render: (v) => <Tag>{v}</Tag> },
               { title: "Notes", dataIndex: "notes", ellipsis: true },
               { title: "", width: 120, render: (_, r) => (r.payroll_id ? <Tag color="purple">via Payroll</Tag> : +r.allocated_amount > 0 ? <span className="muted">Locked</span> : (
                 <Space>
                   {can("expenses", "edit") && <a onClick={() => setEdit(r)}>Edit</a>}
                   {can("expenses", "delete") && (
                     <Popconfirm title="Delete this expense?" onConfirm={async () => (await save(() => api.delete(`/expenses/${r.id}`), "Expense deleted")) && done()}>
                       <a style={{ color: "#dc2626" }}>Delete</a>
                     </Popconfirm>
                   )}
                 </Space>
               )) },
             ]} />

      <FormModal open={!!edit} title={edit?.id ? "Edit expense" : "New expense"} onClose={() => setEdit(null)} onSaved={done} onSubmit={submit}
                 initialValues={edit?.id
                   ? { expense_date: dayjs(edit.expense_date), category: edit.category, amount: +edit.amount, area_id: edit.area_id,
                       payment_mode: edit.payment_mode, paid_to: edit.paid_to, notes: edit.notes }
                   : { expense_date: dayjs(), payment_mode: "CASH", area_id: isAdmin ? null : undefined }}>
        <Row gutter={12}>
          <Col span={12}><Form.Item name="expense_date" label="Date" rules={[{ required: true }]}>
            <DatePicker format="DD-MM-YYYY" style={{ width: "100%" }} disabledDate={(d) => d.isAfter(dayjs(), "day")} /></Form.Item></Col>
          <Col span={12}><Form.Item name="category" label="Category" rules={[{ required: true }]}><Select options={catOptions(true)} /></Form.Item></Col>
          <Col span={12}><Form.Item name="amount" label="Amount (₹)" rules={[{ required: true }]}><InputNumber min={0.01} precision={2} style={{ width: "100%" }} /></Form.Item></Col>
          <Col span={12}><Form.Item name="payment_mode" label="Paid by"><Select options={MODES} /></Form.Item></Col>
          <Col span={12}>
            <Form.Item name="area_id" label="Area" rules={[{ required: !isAdmin, message: "Select an area" }]}
                       extra={isAdmin ? "Leave empty for a head-office expense." : undefined}>
              <AreaSelect allowClear={isAdmin} placeholder={isAdmin ? "Head office (no area)" : "Select area"} />
            </Form.Item>
          </Col>
          <Col span={12}><Form.Item name="paid_to" label="Paid to"><Input /></Form.Item></Col>
          <Col span={24}><Form.Item name="notes" label="Notes"><Input.TextArea rows={2} /></Form.Item></Col>
        </Row>
      </FormModal>
    </>
  );
}
