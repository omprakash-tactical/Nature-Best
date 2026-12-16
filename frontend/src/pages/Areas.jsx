import { useState } from "react";
import { Button, Form, Input, Popconfirm, Space, Switch, Table, Tag } from "antd";
import { PlusOutlined } from "@ant-design/icons";
import api from "../api";
import { useAuth } from "../auth";
import { PageHead } from "../components/common";
import FormModal from "../components/FormModal";
import { dmy, save, useList } from "../utils";

export default function Areas() {
  const { can } = useAuth();
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState(null);
  const { rows, loading, reload, pagination } = useList("/areas", { search: search || undefined });

  return (
    <>
      <PageHead title="Areas">
        <Input.Search placeholder="Search" allowClear onSearch={setSearch} style={{ width: 220 }} />
        {can("areas", "create") && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEdit({})}>New area</Button>}
      </PageHead>
      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination}
             columns={[
               { title: "Name", dataIndex: "name" },
               { title: "Code", dataIndex: "code", render: (v) => <Tag>{v}</Tag> },
               { title: "Description", dataIndex: "description" },
               { title: "Status", dataIndex: "is_active", render: (v) => (v ? <Tag color="green">Active</Tag> : <Tag>Inactive</Tag>) },
               { title: "Created", dataIndex: "created_at", render: dmy },
               { title: "", width: 150, render: (_, r) => (
                 <Space>
                   {can("areas", "edit") && <a onClick={() => setEdit(r)}>Edit</a>}
                   {can("areas", "delete") && r.is_active && (
                     <Popconfirm title="Deactivate this area?" onConfirm={async () => (await save(() => api.delete(`/areas/${r.id}`))) && reload()}>
                       <a style={{ color: "#dc2626" }}>Deactivate</a>
                     </Popconfirm>
                   )}
                 </Space>
               ) },
             ]} />
      <FormModal open={!!edit} title={edit?.id ? "Edit area" : "New area"} onClose={() => setEdit(null)} onSaved={reload}
                 initialValues={edit?.id ? edit : { is_active: true }}
                 onSubmit={(v) => (edit?.id ? api.put(`/areas/${edit.id}`, v) : api.post("/areas", v))}>
        <Form.Item name="name" label="Name" rules={[{ required: true }]}><Input /></Form.Item>
        <Form.Item name="code" label="Short code (used in bill numbers)" rules={[{ required: true }, { pattern: /^[A-Za-z0-9]{2,20}$/, message: "2–20 letters/digits" }]}>
          <Input style={{ textTransform: "uppercase" }} maxLength={20} />
        </Form.Item>
        <Form.Item name="description" label="Description"><Input.TextArea rows={2} /></Form.Item>
        {edit?.id && <Form.Item name="is_active" label="Active" valuePropName="checked"><Switch /></Form.Item>}
      </FormModal>
    </>
  );
}
