import { useState } from "react";
import { Button, Card, DatePicker, Segmented, Space, Table, Typography } from "antd";
import { PrinterOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { useAuth } from "../auth";
import { PageHead } from "../components/common";
import { iso, money, useGet } from "../utils";
import { CATEGORIES } from "./Expenses";

const PRESETS = { month: "This month", lastmonth: "Last month", year: "This year", custom: "Custom" };
const rangeOf = (p, custom) => {
  const now = dayjs();
  if (p === "month") return [now.startOf("month"), now];
  if (p === "lastmonth") return [now.subtract(1, "month").startOf("month"), now.subtract(1, "month").endOf("month")];
  if (p === "year") return [now.startOf("year"), now];
  return custom || [now.startOf("month"), now];
};

export default function ProfitLoss() {
  const { areaParam } = useAuth();
  const [preset, setPreset] = useState("lastmonth");
  const [custom, setCustom] = useState(null);
  const [from, to] = rangeOf(preset, custom);
  const { data, loading } = useGet("/profit-loss", { ...areaParam, date_from: iso(from), date_to: iso(to) }, [preset, custom]);
  const s = data?.summary;
  const n = (v) => Number(v || 0);

  // statement lines: [label, amount, kind]  kind: head | sub (indented) | total
  const lines = s ? [
    ["Sales", n(s.total_sales), "sub"],
    ["Less: sales returns", -n(s.sales_returns), "sub"],
    ["Net revenue", n(s.net_revenue), "head"],
    ["Less: cost of goods sold", -n(s.cost_of_goods_sold), "sub"],
    ["Gross profit", n(s.gross_profit), "total"],
    ["Stock losses (damage, adjustments, count differences)", n(s.stock_loss), "sub"],
    ["Settlement adjustments (cash short / excess, write-offs)", n(s.settlement_adjustments), "sub"],
    ["Operating expenses", -n(s.expenses), "head"],
    ...(data.expenses_by_category || []).map((c) => [CATEGORIES[c.category] || c.category, -n(c.total), "sub2"]),
    ["Net profit / loss", n(s.net_profit), "total"],
  ] : [];
  const margin = s && n(s.net_revenue) > 0 ? ((n(s.net_profit) / n(s.net_revenue)) * 100).toFixed(2) : null;

  return (
    <>
      <PageHead title="Profit & Loss">
        <Segmented value={preset} onChange={setPreset} options={Object.entries(PRESETS).map(([value, label]) => ({ value, label }))} />
        {preset === "custom" && <DatePicker.RangePicker format="DD-MM-YYYY" value={custom} onChange={setCustom} />}
        <Button icon={<PrinterOutlined />} onClick={() => window.print()}>Print</Button>
      </PageHead>
      <Typography.Paragraph type="secondary">
        {from.format("DD MMM YYYY")} – {to.format("DD MMM YYYY")}. Expenses include salaries paid from Payroll, rent, fuel and every other cost.
        Head-office expenses are included when “All areas” is selected.
      </Typography.Paragraph>
      <Card loading={loading} style={{ maxWidth: 760 }}>
        <Table rowKey={(r) => r[0]} pagination={false} showHeader={false} size="small" dataSource={lines}
               columns={[
                 { dataIndex: 0, render: (v, r) => <span style={{ paddingLeft: r[2] === "sub" ? 18 : r[2] === "sub2" ? 40 : 0, fontWeight: r[2] === "sub" || r[2] === "sub2" ? 400 : 700 }}>{v}</span> },
                 { dataIndex: 1, align: "right", width: 170, render: (v, r) => (
                   <span style={{ fontWeight: r[2] === "sub" || r[2] === "sub2" ? 400 : 700,
                                  color: r[2] === "total" ? (v < 0 ? "#dc2626" : "#15803d") : v < 0 ? "#6b7280" : undefined,
                                  fontSize: r[0] === "Net profit / loss" ? 17 : undefined }}>
                     {v < 0 ? `(${money(-v)})` : money(v)}
                   </span>) },
               ]}
               onRow={(r) => ({ style: r[2] === "total" ? { background: "rgba(0,0,0,.04)" } : undefined })} />
        {margin !== null && (
          <Space style={{ marginTop: 10 }} className="muted">Net margin: <b>{margin}%</b> of net revenue · figures in brackets are deductions</Space>
        )}
      </Card>
    </>
  );
}
