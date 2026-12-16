import { useState } from "react";
import { Button, Card, Col, Input, Row, Select, Space, Table, Tabs, Tag, Typography } from "antd";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../auth";
import { PageHead } from "../components/common";
import { dmy, dmyhm, money, qty, useGet, useList } from "../utils";

const MV_COLORS = { PURCHASE: "green", OPENING: "blue", PACK_OUT: "orange", PACK_IN: "cyan", TRANSFER_OUT: "purple",
                    DAMAGE: "red", ADJUSTMENT: "orange" };

function StockTable({ rows, loading, packed }) {
  return (
    <Table rowKey="id" size="small" loading={loading} dataSource={rows} pagination={false} scroll={{ x: 700 }}
           columns={[
             { title: "Product", dataIndex: "product_name" },
             { title: "SKU", dataIndex: "sku", render: (v) => <Tag>{v}</Tag> },
             ...(packed ? [{ title: "Pack size", dataIndex: "pack_weight", align: "right", render: (v) => `${+v * 1000} g` }] : []),
             { title: packed ? "Packets in stock" : "In stock", align: "right",
               render: (_, r) => <b style={{ color: +r.quantity <= 0 ? "#9ca3af" : undefined }}>{qty(r.quantity)} {r.unit}</b> },
             { title: packed ? "Cost / packet" : "Avg cost / kg", dataIndex: "buying_rate", align: "right", render: money },
             { title: "Value", dataIndex: "stock_value", align: "right", render: money },
           ]} />
  );
}

function Ledger() {
  const [type, setType] = useState();
  const [search, setSearch] = useState();
  const { rows, loading, pagination } = useList("/master-stock/movements", { type }, { pageSize: 50 });
  return (
    <>
      <div className="toolbar">
        <Select allowClear placeholder="Type" style={{ width: 170 }} value={type} onChange={setType}
                options={Object.keys(MV_COLORS).map((k) => ({ value: k, label: k.replace("_", " ") }))} />
      </div>
      <Table rowKey="id" size="small" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 800 }}
             columns={[
               { title: "Date", dataIndex: "movement_date", render: dmy },
               { title: "Product", dataIndex: "product_name" },
               { title: "Type", dataIndex: "movement_type", render: (v) => <Tag color={MV_COLORS[v]}>{v.replace("_", " ")}</Tag> },
               { title: "Qty", dataIndex: "quantity", align: "right", render: (v) => <span style={{ color: +v < 0 ? "#dc2626" : "#15803d" }}>{+v > 0 ? "+" : ""}{qty(v)}</span> },
               { title: "Unit cost", dataIndex: "unit_cost", align: "right", render: money },
               { title: "Reference", dataIndex: "reason" },
               { title: "By", dataIndex: "created_by_name" },
               { title: "At", dataIndex: "created_at", render: dmyhm },
             ]} />
    </>
  );
}

export default function MasterStock() {
  const { can } = useAuth();
  const nav = useNavigate();
  const [search, setSearch] = useState("");
  const { data, loading } = useGet("/master-stock", { page_size: 100, search: search || undefined });
  const rows = data?.results || [];
  const bulk = rows.filter((r) => !r.parent_product_id);
  const packed = rows.filter((r) => r.parent_product_id);
  const sum = (a) => a.reduce((t, r) => t + +r.stock_value, 0);

  return (
    <>
      <PageHead title="Master stock">
        <Input.Search placeholder="Product or SKU" allowClear onSearch={setSearch} style={{ width: 220 }} />
        {can("purchases", "create") && <Button onClick={() => nav("/purchases")}>Buy from distributor</Button>}
        {can("packing", "create") && <Button onClick={() => nav("/packing")}>Pack stock</Button>}
        {can("dispatch", "create") && <Button type="primary" onClick={() => nav("/dispatch")}>Dispatch to area</Button>}
      </PageHead>
      <Typography.Paragraph type="secondary">
        The central warehouse. Purchases from distributors arrive here as bulk (kg), are packed into 250 g packets / family packs,
        and a supervisor then dispatches the packets to each area. Executives sell only from their area stock.
      </Typography.Paragraph>
      <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
        <Col xs={12} md={6}><Card size="small"><Typography.Text type="secondary">Bulk stock value</Typography.Text><div style={{ fontSize: 22, fontWeight: 600 }}>{money(sum(bulk))}</div></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Typography.Text type="secondary">Packed stock value</Typography.Text><div style={{ fontSize: 22, fontWeight: 600 }}>{money(sum(packed))}</div></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Typography.Text type="secondary">Bulk items</Typography.Text><div style={{ fontSize: 22, fontWeight: 600 }}>{bulk.filter((r) => +r.quantity > 0).length}</div></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Typography.Text type="secondary">Packed items ready</Typography.Text><div style={{ fontSize: 22, fontWeight: 600 }}>{packed.filter((r) => +r.quantity > 0).length}</div></Card></Col>
      </Row>
      <Tabs items={[
        { key: "b", label: "Bulk (kg)", children: <StockTable rows={bulk} loading={loading} /> },
        { key: "p", label: "Packed (ready to dispatch)", children: <StockTable rows={packed} loading={loading} packed /> },
        { key: "l", label: "Ledger", children: <Ledger /> },
      ]} />
    </>
  );
}
