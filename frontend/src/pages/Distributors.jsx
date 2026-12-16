import { useState } from "react";
import { Button, Col, Form, Input, Row, Switch, Table, Tag } from "antd";
import { PlusOutlined } from "@ant-design/icons";
import api from "../api";
import { useAuth } from "../auth";
import { AreaSelect, PageHead } from "../components/common";
import FormModal from "../components/FormModal";
import { useList } from "../utils";

export default function Distributors() {
  const { can } = useAuth();
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState(null);
  const { rows, loading, reload, pagination } = useList("/distributors", { search: search || undefined });

  return (
    <>
      <PageHead title="Distributors / suppliers">
        <Input.Search placeholder="Name, phone, GSTIN" allowClear onSearch={setSearch} style={{ width: 240 }} />
        {can("masters", "create") && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEdit({})}>New distributor</Button>}
      </PageHead>
      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 800 }}
             columns={[
               { title: "Name", dataIndex: "name" },
               { title: "Contact", dataIndex: "contact_person" },
               { title: "Phone", dataIndex: "phone" },
               { title: "GSTIN", dataIndex: "gstin" },
               { title: "Area", dataIndex: "area_name" },
               { title: "Status", dataIndex: "is_active", render: (v) => (v ? <Tag color="green">Active</Tag> : <Tag>Inactive</Tag>) },
               { title: "", width: 70, render: (_, r) => can("masters", "edit") && <a onClick={() => setEdit(r)}>Edit</a> },
             ]} />
      <FormModal open={!!edit} title={edit?.id ? "Edit distributor" : "New distributor"} onClose={() => setEdit(null)} onSaved={reload}
                 initialValues={edit?.id ? edit : { is_active: true }}
                 onSubmit={(v) => (edit?.id ? api.put(`/distributors/${edit.id}`, v) : api.post("/distributors", v))}>
        <Row gutter={12}>
          <Col span={24}><Form.Item name="name" label="Name" rules={[{ required: true }]}><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="contact_person" label="Contact person"><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="phone" label="Phone" rules={[{ required: true }]}><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="email" label="Email" rules={[{ type: "email" }]}><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="gstin" label="GSTIN" rules={[{ pattern: /^([0-9A-Za-z]{15})?$/, message: "15 characters" }]}><Input style={{ textTransform: "uppercase" }} /></Form.Item></Col>
          <Col span={12}><Form.Item name="area_id" label="Area (optional)"><AreaSelect allowClear /></Form.Item></Col>
          <Col span={24}><Form.Item name="address" label="Address"><Input.TextArea rows={2} /></Form.Item></Col>
          {edit?.id && <Col span={12}><Form.Item name="is_active" label="Active" valuePropName="checked"><Switch /></Form.Item></Col>}
        </Row>
      </FormModal>
    </>
  );
}
