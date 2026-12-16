import { useState } from "react";
import { Button, Col, Form, Input, InputNumber, Popconfirm, Row, Select, Space, Switch, Table, Tag } from "antd";
import { PlusOutlined } from "@ant-design/icons";
import api from "../api";
import { useAuth } from "../auth";
import { PageHead } from "../components/common";
import FormModal from "../components/FormModal";
import { dmyhm, save, useGet, useList } from "../utils";

export default function Users() {
  const { can, user: me } = useAuth();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState();
  const [edit, setEdit] = useState(null); // null | {} (new) | row
  const { rows, loading, reload, pagination } = useList("/users", { search: search || undefined, role });
  const { data: roles } = useGet("/roles");
  const { data: areas } = useGet("/areas", { page_size: 200, is_active: true });
  const areaName = Object.fromEntries((areas?.results || []).map((a) => [a.id, a.code]));

  const submit = (v) => (edit?.id ? api.put(`/users/${edit.id}`, v) : api.post("/users", v));

  return (
    <>
      <PageHead title="Users">
        <Input.Search placeholder="Name, username, phone" allowClear onSearch={setSearch} style={{ width: 240 }} />
        <Select allowClear placeholder="Role" style={{ width: 150 }} value={role} onChange={setRole}
                options={(roles || []).map((r) => ({ value: r.id, label: r.name }))} />
        {can("users", "create") && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEdit({})}>New user</Button>}
      </PageHead>
      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 900 }}
             columns={[
               { title: "Name", dataIndex: "full_name" },
               { title: "Username", dataIndex: "username" },
               { title: "Role", dataIndex: "role_name", render: (v) => <Tag color="teal">{v}</Tag> },
               { title: "Areas", dataIndex: "assigned_areas",
                 render: (ids, r) => r.role_code === "ADMIN" ? <Tag>All areas</Tag> : ids.map((i) => <Tag key={i}>{areaName[i] || i}</Tag>) },
               { title: "Phone", dataIndex: "phone" },
              ...(can("users", "edit") ? [{ title: "Salary / month", dataIndex: "monthly_salary", align: "right",
                render: (v) => (v == null ? "" : `₹${Number(v).toLocaleString("en-IN")}`) }] : []),
               { title: "Active", dataIndex: "is_active", render: (v) => (v ? <Tag color="green">Active</Tag> : <Tag>Inactive</Tag>) },
               { title: "Last login", dataIndex: "last_login", render: dmyhm },
               { title: "", width: 150, render: (_, r) => (
                 <Space>
                   {can("users", "edit") && <a onClick={() => setEdit(r)}>Edit</a>}
                   {can("users", "delete") && r.is_active && r.id !== me.id && (
                     <Popconfirm title="Deactivate this user? They will be logged out everywhere."
                                 onConfirm={async () => (await save(() => api.delete(`/users/${r.id}`), "User deactivated")) && reload()}>
                       <a style={{ color: "#dc2626" }}>Deactivate</a>
                     </Popconfirm>
                   )}
                 </Space>
               ) },
             ]} />

      <FormModal open={!!edit} title={edit?.id ? `Edit ${edit.full_name}` : "New user"} onClose={() => setEdit(null)} onSaved={reload}
                 onSubmit={submit}
                 initialValues={edit?.id ? { ...edit, password: undefined } : { is_active: true, assigned_areas: [], monthly_salary: 0 }}>
        <Row gutter={12}>
          <Col span={12}><Form.Item name="full_name" label="Full name" rules={[{ required: true }]}><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="username" label="Username" rules={[{ required: !edit?.id }]}><Input disabled={!!edit?.id} autoComplete="off" /></Form.Item></Col>
          <Col span={12}><Form.Item name="phone" label="Phone"><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="email" label="Email" rules={[{ type: "email" }]}><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="monthly_salary" label="Monthly salary (₹)"><InputNumber min={0} precision={2} style={{ width: "100%" }} /></Form.Item></Col>
          <Col span={12}>
            <Form.Item name="role_id" label="Role" rules={[{ required: true }]}>
              <Select options={(roles || []).map((r) => ({ value: r.id, label: r.name }))} />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item name="password" label={edit?.id ? "New password (leave blank to keep)" : "Password"}
                       rules={[{ required: !edit?.id }, { min: 8, message: "At least 8 characters" }]}>
              <Input.Password autoComplete="new-password" />
            </Form.Item>
          </Col>
          <Col span={24}>
            <Form.Item name="assigned_areas" label="Areas (user sees only these areas' data)" extra="Admins always see all areas.">
              <Select mode="multiple" options={(areas?.results || []).map((a) => ({ value: a.id, label: `${a.name} (${a.code})` }))} />
            </Form.Item>
          </Col>
          {edit?.id && <Col span={12}><Form.Item name="is_active" label="Active" valuePropName="checked"><Switch /></Form.Item></Col>}
        </Row>
      </FormModal>
    </>
  );
}
