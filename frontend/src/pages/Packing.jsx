import { useState } from "react";
import { Alert, Button, Col, DatePicker, Form, Input, InputNumber, Row, Select, Table, Tag, Typography } from "antd";
import { CATEGORIES } from "./Expenses";
import { PlusOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import api from "../api";
import { useAuth } from "../auth";
import { PageHead } from "../components/common";
import FormModal from "../components/FormModal";
import { dmy, iso, money, qty, useGet, useList } from "../utils";

const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;

export default function Packing() {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const { rows, loading, reload, pagination } = useList("/packing", {});
  const { data: options, reload: reloadOptions } = useGet("/packing/options");
  const byPack = Object.fromEntries((options || []).map((o) => [o.pack_id, o]));
  // expenses (wrapper, labour, electricity ...) whose cost can be added to the packs; needs permission to see expenses
  const canCost = can("expenses", "edit");
  const { data: costs, reload: reloadCosts } = useGet(canCost && can("packing", "create") ? "/packing/costs" : null);
  const costById = Object.fromEntries((costs || []).map((c) => [c.id, c]));

  return (
    <>
      <PageHead title="Packing">
        {can("packing", "create") && <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>New packing run</Button>}
      </PageHead>
      <Typography.Paragraph type="secondary">
        Break a large bulk bag (kg, in master stock) into small branded packets — 250 g packets, family packs. Bulk goes out of master stock,
        packets come in, and each packet's cost is the bulk cost + wastage + pouch / branding cost. Packed stock is then dispatched to areas.
      </Typography.Paragraph>
      <Table rowKey="id" loading={loading} dataSource={rows} pagination={pagination} scroll={{ x: 1200 }}
             columns={[
               { title: "Run", dataIndex: "run_number" },
               { title: "Date", dataIndex: "run_date", render: dmy },
               { title: "Bulk used", render: (_, r) => <>{r.source_name}: <b>{qty(+r.kg_packed + +r.wastage_kg)} kg</b></> },
               { title: "Packed into", render: (_, r) => <>{r.pack_name} <Tag>{r.pack_sku}</Tag></> },
               { title: "Packets", dataIndex: "packs", align: "right", render: (v) => <b>{qty(v)}</b> },
               { title: "Wastage", dataIndex: "wastage_kg", align: "right", render: (v) => `${qty(v)} kg` },
               { title: "Pouch / branding", dataIndex: "material_cost_per_pack", align: "right", render: (v) => `${money(v)} / pkt` },
               { title: "Overheads added", dataIndex: "overhead_cost", align: "right", render: (v) => (+v ? money(v) : <span className="muted">—</span>) },
               { title: "Cost / packet", dataIndex: "pack_unit_cost", align: "right", render: money },
               { title: "Packed by", dataIndex: "created_by_name" },
             ]} />

      <FormModal open={open} width={640} title="New packing run" onClose={() => setOpen(false)}
                 onSaved={() => { reload(); reloadOptions(); reloadCosts(); }}
                 initialValues={{ run_date: dayjs(), wastage_kg: 0, material_cost_per_pack: 0, overheads: [] }}
                 onSubmit={(v) => api.post("/packing", {
                   ...v, run_date: iso(v.run_date),
                   overheads: (v.overheads || []).filter((o) => o?.expense_id).map((o) => ({ expense_id: o.expense_id, amount: o.amount ?? null })),
                 })}>
        {(form) => (
          <Row gutter={12}>
            <Col span={12}><Form.Item name="run_date" label="Date" rules={[{ required: true }]}>
              <DatePicker format="DD-MM-YYYY" style={{ width: "100%" }} disabledDate={(d) => d.isAfter(dayjs(), "day")} /></Form.Item></Col>
            <Col span={24}>
              <Form.Item name="pack_product_id" label="Pack to make" rules={[{ required: true, message: "Select a pack" }]}
                         extra="Packs are products with a bulk product set in Masters → Products.">
                <Select showSearch optionFilterProp="label" placeholder="e.g. Almonds — 250 g Packet"
                        options={(options || []).map((o) => ({ value: o.pack_id, label: `${o.pack_name} (from ${o.source_name}) · ${qty(o.bulk_available)} kg in master` }))} />
              </Form.Item>
            </Col>
            <Col span={8}><Form.Item name="packs" label="Packets to make" rules={[{ required: true }]}><InputNumber min={1} precision={0} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="wastage_kg" label="Wastage (kg)"><InputNumber min={0} precision={3} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={8}><Form.Item name="material_cost_per_pack" label="Pouch + branding ₹ / packet"><InputNumber min={0} precision={2} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={24}>
              <Form.Item noStyle shouldUpdate>
                {() => {
                  const o = byPack[form.getFieldValue("pack_product_id")];
                  const packs = +form.getFieldValue("packs") || 0;
                  if (!o || !packs) return null;
                  const kgPacked = r2(packs * +o.pack_weight);
                  const used = r2(kgPacked + (+form.getFieldValue("wastage_kg") || 0));
                  const extra = (form.getFieldValue("overheads") || []).reduce((t, h) => t + (h?.expense_id ? (h.amount ?? +costById[h.expense_id]?.remaining ?? 0) : 0), 0);
                  const cost = r2((used * +o.bulk_cost + packs * (+form.getFieldValue("material_cost_per_pack") || 0) + extra) / packs);
                  const short = used > +o.bulk_available;
                  return (
                    <div style={{ background: "rgba(0,0,0,.03)", borderRadius: 8, padding: "10px 14px" }}>
                      <div>{packs} × {+o.pack_weight * 1000} g = <b>{qty(kgPacked)} kg</b> packed · bulk used incl. wastage <b>{qty(used)} kg</b> of {qty(o.bulk_available)} kg available</div>
                      <div>Bulk cost {money(o.bulk_cost)} / kg{extra ? ` + overheads ${money(extra)}` : ""} → each packet costs <b>{money(cost)}</b></div>
                      {short && <Alert type="error" showIcon style={{ marginTop: 8 }} message="Not enough bulk in master stock. Buy more from the distributor first." />}
                    </div>
                  );
                }}
              </Form.Item>
            </Col>
            {canCost && (
              <Col span={24}>
                <Form.Item label="Add running costs to these packets (wrapper, labour, electricity ...)"
                           extra="Pick expenses you already recorded. The part you add becomes product cost and is no longer counted again as a running expense; it reaches profit when the packets are sold.">
                  <Form.List name="overheads">
                    {(fields, { add, remove }) => (
                      <>
                        {fields.map((f) => (
                          <Row gutter={8} key={f.key} style={{ marginBottom: 6 }}>
                            <Col span={14}>
                              <Form.Item name={[f.name, "expense_id"]} noStyle rules={[{ required: true, message: "Pick an expense" }]}>
                                <Select showSearch optionFilterProp="label" placeholder="Expense" style={{ width: "100%" }}
                                        onChange={() => form.setFieldValue(["overheads", f.name, "amount"], undefined)}
                                        options={(costs || []).map((c) => ({ value: c.id, label: `${CATEGORIES[c.category]} · ${dmy(c.expense_date)} · ${c.paid_to || c.notes || ""} · ${money(c.remaining)} left` }))} />
                              </Form.Item>
                            </Col>
                            <Col span={8}>
                              <Form.Item name={[f.name, "amount"]} noStyle>
                                <InputNumber min={0.01} precision={2} style={{ width: "100%" }}
                                             max={+costById[form.getFieldValue(["overheads", f.name, "expense_id"])]?.remaining || undefined}
                                             placeholder={`₹ (all ${money(costById[form.getFieldValue(["overheads", f.name, "expense_id"])]?.remaining ?? 0)})`} />
                              </Form.Item>
                            </Col>
                            <Col span={2}><Button type="text" danger onClick={() => remove(f.name)}>✕</Button></Col>
                          </Row>
                        ))}
                        <Button size="small" icon={<PlusOutlined />} onClick={() => add({})} disabled={!(costs || []).length}>
                          {(costs || []).length ? "Add an expense" : "No unallocated expenses (record them in Expenses first)"}
                        </Button>
                      </>
                    )}
                  </Form.List>
                </Form.Item>
              </Col>
            )}
            <Col span={24} style={{ marginTop: 12 }}><Form.Item name="notes" label="Notes"><Input /></Form.Item></Col>
          </Row>
        )}
      </FormModal>
    </>
  );
}
