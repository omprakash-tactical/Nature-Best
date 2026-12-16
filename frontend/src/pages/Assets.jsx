import { useState } from "react";
import { Alert, Button, Col, DatePicker, Descriptions, Drawer, Form, Input, InputNumber, List, Row, Select, Space, Switch, Table, Tag, Upload } from "antd";
import { PlusOutlined, UploadOutlined, WarningOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api, { download } from "../api";
import { useAuth } from "../auth";
import { AreaSelect, PageHead, StatusTag, UserSelect } from "../components/common";
import FormModal from "../components/FormModal";
import { dmy, iso, money, save, useGet, useList } from "../utils";

const STATUSES = ["ACTIVE", "IN_REPAIR", "DAMAGED", "LOST", "DISPOSED"];

function WarrantyTag({ a }) {
  const d = a.warranty_days_left;
  if (d === null || d === undefined) return <Tag>No warranty</Tag>;
  if (d < 0) return <Tag color="default">Expired {dmy(a.warranty_end_date)}</Tag>;
  return <Tag color={d <= 30 ? "orange" : "green"}>{d} days left</Tag>;
}

function AssetDrawer({ id, onClose, onChanged }) {
  const { can } = useAuth();
  const { data: a, reload } = useGet(id ? `/assets/${id}` : null, {}, [id]);
  const [repair, setRepair] = useState(false);
  const [kind, setKind] = useState("BILL");
  if (!id) return null;
  return (
    <Drawer open onClose={onClose} width={720} title={a ? `${a.asset_code} — ${a.asset_name}` : "Asset"}>
      {a && (
        <>
          {a.repair_claimable_under_warranty && <Alert type="success" showIcon style={{ marginBottom: 12 }} message="This asset is still under warranty — the repair can be claimed from the vendor." />}
          {(a.status === "DAMAGED" || a.status === "LOST") && !a.repair_claimable_under_warranty &&
            <Alert type="warning" showIcon style={{ marginBottom: 12 }} message="Not covered by warranty — repair or replacement is at your cost." />}
          <Descriptions bordered size="small" column={2} items={[
            { label: "Status", children: <StatusTag value={a.status} /> },
            { label: "Warranty", children: a.warranty_status },
            { label: "Category", children: a.category_name }, { label: "Area", children: a.area_name },
            { label: "Purchased", children: dmy(a.purchase_date) }, { label: "Cost", children: money(a.purchase_cost) },
            { label: "Vendor", children: a.vendor }, { label: "Serial no.", children: a.serial_number },
            { label: "Assigned to", children: a.assigned_to_name || "—" }, { label: "Location", children: a.location || "—" },
            { label: "Warranty from", children: dmy(a.warranty_start_date) }, { label: "Warranty till", children: dmy(a.warranty_end_date) },
            { label: "Notes", children: a.notes || "—", span: 2 },
          ]} />
          <h4 style={{ marginTop: 20 }}>Repairs / maintenance</h4>
          <Table rowKey="id" size="small" pagination={false} dataSource={a.repairs}
                 columns={[{ title: "Date", dataIndex: "repair_date", render: dmy }, { title: "Issue", dataIndex: "issue" },
                           { title: "By", dataIndex: "repaired_by" }, { title: "Cost", dataIndex: "cost", align: "right", render: money },
                           { title: "Warranty", dataIndex: "covered_by_warranty", render: (v) => (v ? <Tag color="green">Covered</Tag> : "") }]} />
          {can("assets", "edit") && <Button style={{ marginTop: 8 }} onClick={() => setRepair(true)}>Add repair</Button>}

          <h4 style={{ marginTop: 20 }}>Documents (bill, warranty card, photos)</h4>
          <List size="small" dataSource={a.attachments} locale={{ emptyText: "No files" }}
                renderItem={(f) => (
                  <List.Item actions={[<a key="d" onClick={() => download(`/assets/${a.id}/attachments/${f.id}`, {}, f.file_path.split("/").pop())}>Download</a>]}>
                    <Tag>{f.kind}</Tag> {dmy(f.created_at)}
                  </List.Item>
                )} />
          {can("assets", "edit") && (
            <Space style={{ marginTop: 8 }}>
              <Select value={kind} onChange={setKind} style={{ width: 140 }} options={["BILL", "WARRANTY", "PHOTO"].map((k) => ({ value: k, label: k }))} />
              <Upload showUploadList={false} accept=".pdf,.jpg,.jpeg,.png,.webp"
                      customRequest={async ({ file }) => {
                        const fd = new FormData();
                        fd.append("kind", kind);
                        fd.append("file", file);
                        if (await save(() => api.post(`/assets/${a.id}/attachments`, fd), "Uploaded")) reload();
                      }}>
                <Button icon={<UploadOutlined />}>Upload (PDF/JPG/PNG, max 5 MB)</Button>
              </Upload>
            </Space>
          )}
        </>
      )}
      <FormModal open={repair} title="Add repair" onClose={() => setRepair(false)} onSaved={() => { reload(); onChanged(); }}
                 initialValues={{ repair_date: dayjs(), cost: 0, covered_by_warranty: !!a?.repair_claimable_under_warranty }}
                 onSubmit={(v) => api.post(`/assets/${id}/repairs`, { ...v, repair_date: iso(v.repair_date) })}>
        <Form.Item name="repair_date" label="Date" rules={[{ required: true }]}><DatePicker format="DD-MM-YYYY" /></Form.Item>
        <Form.Item name="issue" label="Issue / work done" rules={[{ required: true }]}><Input.TextArea rows={2} /></Form.Item>
        <Form.Item name="repaired_by" label="Repaired by"><Input /></Form.Item>
        <Form.Item name="cost" label="Cost (₹)"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item>
        <Form.Item name="covered_by_warranty" label="Covered by warranty" valuePropName="checked"><Switch /></Form.Item>
      </FormModal>
    </Drawer>
  );
}

export default function Assets() {
  const { can, areaParam } = useAuth();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState();
  const [edit, setEdit] = useState(null);
  const [view, setView] = useState(null);
  const { rows, loading, reload, pagination } = useList("/assets", { ...areaParam, search: search || undefined, status });
  const { data: expiring } = useGet("/assets/warranty-expiring", { ...areaParam, days: 30 });
  const { data: cats } = useGet("/asset-categories");

  const toForm = (a) => ({ ...a, purchase_cost: +a.purchase_cost,
    purchase_date: a.purchase_date && dayjs(a.purchase_date),
    warranty_start_date: a.warranty_start_date && dayjs(a.warranty_start_date),
    warranty_end_date: a.warranty_end_date && dayjs(a.warranty_end_date) });
  const fromForm = (v) => ({ ...v, purchase_date: iso(v.purchase_date), warranty_start_date: iso(v.warranty_start_date) || null,
    warranty_end_date: iso(v.warranty_end_date) || null });

  return (
    <>
      <PageHead title="Assets">
        <Input.Search placeholder="Name, code, serial" allowClear onSearch={setSearch} style={{ width: 220 }} />
        <Select allowClear placeholder="Status" style={{ width: 140 }} value={status} onChange={setStatus}
                options={STATUSES.map((s) => ({ value: s, label: s.replace("_", " ") }))} />
        {can("assets", "create") && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEdit({})}>New asset</Button>}
      </PageHead>
      {expiring?.length > 0 && (
        <Alert type="warning" showIcon icon={<WarningOutlined />} style={{ marginBottom: 12 }}
               message={`${expiring.length} warrant${expiring.length > 1 ? "ies expire" : "y expires"} in the next 30 days`}
               description={expiring.map((a) => `${a.asset_code} ${a.asset_name} (${a.warranty_days_left} days)`).join(" · ")} />
      )}
      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 1000 }}
             onRow={(r) => ({ onDoubleClick: () => setView(r.id) })}
             columns={[
               { title: "Code", dataIndex: "asset_code", render: (v) => <Tag>{v}</Tag> },
               { title: "Asset", dataIndex: "asset_name" },
               { title: "Category", dataIndex: "category_name" },
               { title: "Area", dataIndex: "area_name" },
               { title: "Status", dataIndex: "status", render: (v) => <StatusTag value={v} /> },
               { title: "Warranty", render: (_, a) => <WarrantyTag a={a} /> },
               { title: "Cost", dataIndex: "purchase_cost", align: "right", render: money },
               { title: "Assigned to", dataIndex: "assigned_to_name" },
               { title: "", width: 110, render: (_, r) => (
                 <><a onClick={() => setView(r.id)}>View</a>{can("assets", "edit") && <> · <a onClick={() => setEdit(r)}>Edit</a></>}</>
               ) },
             ]} />
      <FormModal open={!!edit} width={720} title={edit?.id ? "Edit asset" : "New asset"} onClose={() => setEdit(null)} onSaved={reload}
                 initialValues={edit?.id ? toForm(edit) : { status: "ACTIVE", under_warranty: false, purchase_cost: 0,
                                                             area_id: areaParam.area ? +areaParam.area : undefined }}
                 onSubmit={(v) => (edit?.id ? api.put(`/assets/${edit.id}`, fromForm(v)) : api.post("/assets", fromForm(v)))}>
        {(form) => (
          <Row gutter={12}>
            <Col span={16}><Form.Item name="asset_name" label="Asset name" rules={[{ required: true }]}><Input /></Form.Item></Col>
            <Col span={8}><Form.Item name="asset_code" label="Asset code" rules={[{ required: true }]}><Input style={{ textTransform: "uppercase" }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="category_id" label="Category" rules={[{ required: true }]}>
              <Select options={(cats || []).map((c) => ({ value: c.id, label: c.name }))} /></Form.Item></Col>
            <Col span={8}><Form.Item name="area_id" label="Area" rules={[{ required: true }]}><AreaSelect /></Form.Item></Col>
            <Col span={8}><Form.Item name="status" label="Status"><Select options={STATUSES.map((s) => ({ value: s, label: s.replace("_", " ") }))} /></Form.Item></Col>
            <Col span={8}><Form.Item name="purchase_date" label="Purchase date" rules={[{ required: true }]}><DatePicker format="DD-MM-YYYY" style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="purchase_cost" label="Cost (₹)"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="vendor" label="Vendor"><Input /></Form.Item></Col>
            <Col span={8}><Form.Item name="serial_number" label="Serial number"><Input /></Form.Item></Col>
            {can("users", "view") && <Col span={8}><Form.Item name="assigned_to" label="Assigned to"><UserSelect /></Form.Item></Col>}
            <Col span={8}><Form.Item name="location" label="Location"><Input /></Form.Item></Col>
            <Col span={8}><Form.Item name="under_warranty" label="Under warranty" valuePropName="checked"><Switch /></Form.Item></Col>
            <Form.Item noStyle shouldUpdate={(a, b) => a.under_warranty !== b.under_warranty}>
              {() => form.getFieldValue("under_warranty") && (
                <>
                  <Col span={8}><Form.Item name="warranty_start_date" label="Warranty from"><DatePicker format="DD-MM-YYYY" style={{ width: "100%" }} /></Form.Item></Col>
                  <Col span={8}><Form.Item name="warranty_end_date" label="Warranty till" rules={[{ required: true }]}><DatePicker format="DD-MM-YYYY" style={{ width: "100%" }} /></Form.Item></Col>
                </>
              )}
            </Form.Item>
            <Col span={24}><Form.Item name="notes" label="Notes"><Input.TextArea rows={2} /></Form.Item></Col>
          </Row>
        )}
      </FormModal>
      <AssetDrawer id={view} onClose={() => setView(null)} onChanged={reload} />
    </>
  );
}
