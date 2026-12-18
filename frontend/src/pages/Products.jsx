import { useState } from "react";
import { Button, Col, Form, Input, InputNumber, Popconfirm, Row, Select, Switch, Table, Tag } from "antd";
import { PlusOutlined } from "@ant-design/icons";
import api from "../api";
import { useAuth } from "../auth";
import { PageHead } from "../components/common";
import FormModal from "../components/FormModal";
import { qty, save, useGet, useList } from "../utils";

export default function Products() {
  const { can } = useAuth();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState();
  const [edit, setEdit] = useState(null);
  const { rows, loading, reload, pagination } = useList("/products", { search: search || undefined, category });
  const { data: cats, reload: reloadCats } = useGet("/categories");
  const { data: units } = useGet("/units");
  const { data: bulkList } = useGet("/products", { kind: "BULK", page_size: 200, is_active: true });

  const addCategory = async () => {
    const name = window.prompt("New category name");
    if (name && (await save(() => api.post("/categories", { name }), "Category added"))) reloadCats();
  };

  return (
    <>
      <PageHead title="Products">
        <Input.Search placeholder="Name or SKU" allowClear onSearch={setSearch} style={{ width: 220 }} />
        <Select allowClear placeholder="Category" style={{ width: 170 }} value={category} onChange={setCategory}
                options={(cats || []).map((c) => ({ value: c.id, label: c.name }))} />
        {can("masters", "create") && <Button onClick={addCategory}>+ Category</Button>}
        {can("masters", "create") && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEdit({})}>New product</Button>}
      </PageHead>
      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 800 }}
             columns={[
               { title: "Product", dataIndex: "name" },
               { title: "SKU", dataIndex: "sku", render: (v) => <Tag>{v}</Tag> },
               { title: "Category", dataIndex: "category_name" },
               { title: "Pack of", render: (_, r) => (r.parent_name ? <>{r.parent_name} · <b>{+r.pack_weight * 1000} g</b></> : <Tag color="blue">Bulk</Tag>) },
               { title: "Unit", dataIndex: "unit_symbol" },
               { title: "HSN", dataIndex: "hsn_code" },
               { title: "Reorder level", dataIndex: "reorder_level", align: "right", render: qty },
               { title: "Status", dataIndex: "is_active", render: (v) => (v ? <Tag color="green">Active</Tag> : <Tag>Inactive</Tag>) },
               { title: "", width: 120, render: (_, r) => (
                 <>
                   {can("masters", "edit") && <a onClick={() => setEdit(r)}>Edit</a>}
                   {can("masters", "delete") && (
                     <Popconfirm title="Delete this product? (Only possible if it was never bought, stocked or sold — untick Active instead.)"
                                 onConfirm={async () => (await save(() => api.delete(`/products/${r.id}`), "Product deleted")) && reload()}>
                       {" · "}<a style={{ color: "#dc2626" }}>Delete</a>
                     </Popconfirm>
                   )}
                 </>
               ) },
             ]} />
      <FormModal open={!!edit} title={edit?.id ? "Edit product" : "New product"} onClose={() => setEdit(null)} onSaved={reload}
                 initialValues={edit?.id ? { ...edit, reorder_level: +edit.reorder_level, pack_weight: edit.pack_weight ? +edit.pack_weight : undefined } : { is_active: true, reorder_level: 0 }}
                 onSubmit={(v) => (edit?.id ? api.put(`/products/${edit.id}`, v) : api.post("/products", v))}>
        <Row gutter={12}>
          <Col span={24}><Form.Item name="name" label="Product name" rules={[{ required: true }]}><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="sku" label="SKU / code" rules={[{ required: true }]}><Input style={{ textTransform: "uppercase" }} /></Form.Item></Col>
          <Col span={12}><Form.Item name="hsn_code" label="HSN code"><Input /></Form.Item></Col>
          <Col span={12}>
            <Form.Item name="category_id" label="Category">
              <Select allowClear options={(cats || []).map((c) => ({ value: c.id, label: c.name }))} />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item name="unit_id" label="Unit" rules={[{ required: true }]}>
              <Select options={(units || []).map((u) => ({ value: u.id, label: `${u.name} (${u.symbol})` }))} />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item name="reorder_level" label="Reorder level" extra="Stock below this is flagged as low">
              <InputNumber min={0} style={{ width: "100%" }} />
            </Form.Item>
          </Col>
          <Col span={16}>
            <Form.Item name="parent_product_id" label="Pack of (bulk product)" extra="Leave empty for a bulk product bought by the kg">
              <Select allowClear showSearch optionFilterProp="label" placeholder="e.g. Almonds (Badam)"
                      options={(bulkList?.results || []).filter((b) => b.id !== edit?.id).map((b) => ({ value: b.id, label: `${b.name} · ${b.sku}` }))} />
            </Form.Item>
          </Col>
          <Col span={8}>
            <Form.Item name="pack_weight" label="Pack weight (kg)" extra="250 g = 0.25">
              <InputNumber min={0.001} precision={3} style={{ width: "100%" }} />
            </Form.Item>
          </Col>
          {edit?.id && <Col span={12}><Form.Item name="is_active" label="Active" valuePropName="checked"><Switch /></Form.Item></Col>}
        </Row>
      </FormModal>
    </>
  );
}
