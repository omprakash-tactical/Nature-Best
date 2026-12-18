import { useState } from "react";
import { Button, Col, Form, Input, Popconfirm, Row, Select, Switch, Table, Tag } from "antd";
import { PlusOutlined } from "@ant-design/icons";
import api from "../api";
import { useAuth } from "../auth";
import { AreaSelect, PageHead } from "../components/common";
import FormModal from "../components/FormModal";
import { save, useList } from "../utils";

export const SUPPLIER_TYPES = { DISTRIBUTOR: "Distributor", MANUFACTURER: "Manufacturer", SUPPLIER: "Supplier" };
const TYPE_COLORS = { DISTRIBUTOR: "blue", MANUFACTURER: "purple", SUPPLIER: "cyan" };
export const supplierTypeOptions = Object.entries(SUPPLIER_TYPES).map(([value, label]) => ({ value, label }));

export default function Distributors() {
  const { can } = useAuth();
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState(null);
  const [type, setType] = useState();
  const { rows, loading, reload, pagination } = useList("/distributors", { search: search || undefined, type });

  return (
    <>
      <PageHead title="Distributors, manufacturers & suppliers">
        <Input.Search placeholder="Name, phone, GSTIN" allowClear onSearch={setSearch} style={{ width: 240 }} />
        <Select allowClear placeholder="Type" style={{ width: 150 }} value={type} onChange={setType} options={supplierTypeOptions} />
        {can("masters", "create") && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEdit({})}>New supplier</Button>}
      </PageHead>
      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 800 }}
             columns={[
               { title: "Name", dataIndex: "name" },
               { title: "Type", dataIndex: "supplier_type", render: (v) => <Tag color={TYPE_COLORS[v]}>{SUPPLIER_TYPES[v]}</Tag> },
               { title: "Contact", dataIndex: "contact_person" },
               { title: "Phone", dataIndex: "phone" },
               { title: "GSTIN", dataIndex: "gstin" },
               { title: "Area", dataIndex: "area_name" },
               { title: "Status", dataIndex: "is_active", render: (v) => (v ? <Tag color="green">Active</Tag> : <Tag>Inactive</Tag>) },
               { title: "", width: 110, render: (_, r) => (
                 <>
                   {can("masters", "edit") && <a onClick={() => setEdit(r)}>Edit</a>}
                   {can("masters", "delete") && (
                     <Popconfirm title="Delete this supplier? (Not possible once you have bought from them — untick Active instead.)"
                                 onConfirm={async () => (await save(() => api.delete(`/distributors/${r.id}`), "Supplier deleted")) && reload()}>
                       {" · "}<a style={{ color: "#dc2626" }}>Delete</a>
                     </Popconfirm>
                   )}
                 </>
               ) },
             ]} />
      <FormModal open={!!edit} title={edit?.id ? "Edit supplier" : "New supplier"} onClose={() => setEdit(null)} onSaved={reload}
                 initialValues={edit?.id ? edit : { is_active: true, supplier_type: "DISTRIBUTOR" }}
                 onSubmit={(v) => (edit?.id ? api.put(`/distributors/${edit.id}`, v) : api.post("/distributors", v))}>
        <Row gutter={12}>
          <Col span={16}><Form.Item name="name" label="Name" rules={[{ required: true }]}><Input /></Form.Item></Col>
          <Col span={8}><Form.Item name="supplier_type" label="Type" rules={[{ required: true }]}><Select options={supplierTypeOptions} /></Form.Item></Col>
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
