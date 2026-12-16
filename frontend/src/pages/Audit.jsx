import { useState } from "react";
import { DatePicker, Select, Table, Tag, Typography } from "antd";
import { PageHead } from "../components/common";
import { dmyhm, iso, useList } from "../utils";

const ACTIONS = ["CREATE", "UPDATE", "DELETE", "APPROVE", "UNLOCK", "LOGIN"];
const COLORS = { CREATE: "green", UPDATE: "blue", DELETE: "red", APPROVE: "purple", UNLOCK: "volcano", LOGIN: "default" };

export default function Audit() {
  const [action, setAction] = useState();
  const [dates, setDates] = useState(null);
  const { rows, loading, pagination } = useList("/audit", { action, date_from: iso(dates?.[0]), date_to: iso(dates?.[1]) }, { pageSize: 50 });
  return (
    <>
      <PageHead title="Audit log">
        <Select allowClear placeholder="Action" style={{ width: 140 }} value={action} onChange={setAction}
                options={ACTIONS.map((a) => ({ value: a, label: a }))} />
        <DatePicker.RangePicker format="DD-MM-YYYY" value={dates} onChange={setDates} />
      </PageHead>
      <Table rowKey="id" size="small" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 1000 }}
             columns={[
               { title: "When", dataIndex: "created_at", render: dmyhm, width: 150 },
               { title: "User", dataIndex: "user_name" },
               { title: "Action", dataIndex: "action", render: (v) => <Tag color={COLORS[v]}>{v}</Tag> },
               { title: "Record", render: (_, r) => `${r.entity} #${r.entity_id}` },
               { title: "Area", dataIndex: "area_name" },
               { title: "Changes", dataIndex: "changes", render: (v) => (
                 <Typography.Text style={{ fontSize: 12 }} ellipsis={{ tooltip: JSON.stringify(v, null, 1) }}>
                   {Object.entries(v || {}).map(([k, x]) => `${k}: ${Array.isArray(x) ? `${x[0]} → ${x[1]}` : JSON.stringify(x)}`).join(" · ")}
                 </Typography.Text>
               ) },
               { title: "IP", dataIndex: "ip_address", width: 120 },
             ]} />
    </>
  );
}
