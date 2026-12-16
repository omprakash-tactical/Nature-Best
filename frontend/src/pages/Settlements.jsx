import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Alert, Button, DatePicker, Form, Select, Table } from "antd";
import { PlusOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api from "../api";
import { useAuth } from "../auth";
import { AreaSelect, PageHead, StatusTag, UserSelect } from "../components/common";
import FormModal from "../components/FormModal";
import { money, useList } from "../utils";

export default function Settlements() {
  const { can, areaParam } = useAuth();
  const nav = useNavigate();
  const [status, setStatus] = useState();
  const [creating, setCreating] = useState(false);
  const { rows, loading, pagination } = useList("/settlements", { ...areaParam, status });

  return (
    <>
      <PageHead title="Monthly settlements">
        <Select allowClear placeholder="Status" style={{ width: 140 }} value={status} onChange={setStatus}
                options={["DRAFT", "SUBMITTED", "APPROVED"].map((s) => ({ value: s, label: s }))} />
        {can("settlements", "create") && <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>Start settlement</Button>}
      </PageHead>
      <Alert type="info" showIcon style={{ marginBottom: 12 }}
             message="Month-end: the system works out expected cash and stock; you enter what was actually counted, record the gaps, then submit. Once someone else approves it, that month is locked for the area." />
      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 900 }}
             onRow={(r) => ({ onClick: () => nav(`/settlements/${r.id}`), style: { cursor: "pointer" } })}
             columns={[
               { title: "Month", dataIndex: "period", render: (v) => dayjs(v).format("MMMM YYYY") },
               { title: "Area", dataIndex: "area_name" },
               { title: "For", dataIndex: "user_name", render: (v) => v || "Whole area" },
               { title: "Status", dataIndex: "status", render: (v) => <StatusTag value={v} /> },
               { title: "Sales", dataIndex: "total_sales", align: "right", render: money },
               { title: "Expected cash", dataIndex: "expected_cash", align: "right", render: money },
               { title: "Actual cash", dataIndex: "actual_cash", align: "right", render: money },
               { title: "Difference", dataIndex: "cash_difference", align: "right",
                 render: (v) => <span style={{ color: +v < 0 ? "#dc2626" : +v > 0 ? "#15803d" : undefined }}>{money(v)}</span> },
             ]} />
      <FormModal open={creating} title="Start month-end settlement" okText="Start" onClose={() => setCreating(false)}
                 onSaved={(r) => nav(`/settlements/${r.id}`)}
                 initialValues={{ period: dayjs().subtract(1, "month"), area_id: areaParam.area ? +areaParam.area : undefined }}
                 onSubmit={(v) => api.post("/settlements", { area_id: v.area_id, period: dayjs(v.period).startOf("month").format("YYYY-MM-DD"), user_id: v.user_id || null })}>
        <Form.Item name="area_id" label="Area" rules={[{ required: true }]}><AreaSelect /></Form.Item>
        <Form.Item name="period" label="Month" rules={[{ required: true }]}>
          <DatePicker picker="month" format="MMMM YYYY" disabledDate={(d) => d.isAfter(dayjs(), "month")} />
        </Form.Item>
        {can("users", "view") && (
          <Form.Item name="user_id" label="Only for one salesperson / driver (optional)"
                     extra="Leave empty to settle the whole area (this also counts stock and locks the month).">
            <UserSelect />
          </Form.Item>
        )}
      </FormModal>
    </>
  );
}
