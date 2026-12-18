import { ChannelTag } from "./ChannelRates";
import { useState } from "react";
import { Button, Card, Col, DatePicker, Empty, Row, Segmented, Space, Statistic, Table, Tooltip } from "antd";
import { DownloadOutlined, ReloadOutlined } from "@ant-design/icons";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import dayjs from "dayjs";
import { download } from "../api";
import { useAuth } from "../auth";
import { PageHead } from "../components/common";
import { iso, money, money0, qty, useGet } from "../utils";

const C = { sales: "#0f766e", profit: "#d97706", purchases: "#6366f1" };
const short = (v) => (Math.abs(v) >= 1e5 ? `₹${(v / 1e5).toFixed(1)}L` : Math.abs(v) >= 1e3 ? `₹${(v / 1e3).toFixed(0)}k` : `₹${v}`);

export default function Dashboard() {
  const { areaParam } = useAuth();
  const [range, setRange] = useState("month");
  const [custom, setCustom] = useState(null);
  const params = { ...areaParam, ...(range === "custom" && custom ? { date_from: iso(custom[0]), date_to: iso(custom[1]) } : { range }) };
  const { data, loading, reload } = useGet("/dashboard", params);
  const s = data?.summary;

  const kpis = s ? [
    ["Total sales", s.total_sales, `${s.sale_count} bills`],
    ["Total purchases", s.total_purchases, `${s.purchase_count} purchases`],
    ["Gross profit", s.gross_profit, `on revenue ${money0(s.net_revenue)}`],
    ["Net profit / loss", s.net_profit, s.expenses == null ? `stock loss ${money0(s.stock_loss)} · adj. ${money0(s.settlement_adjustments)}`
      : `after expenses ${money0(s.expenses)} · stock loss ${money0(s.stock_loss)}`],
    ["Udhar outstanding", s.udhar_outstanding, `given ${money0(s.udhar_given)} · collected ${money0(s.udhar_collected)}`],
    ["Stock value", s.stock_value, `${s.low_stock_items} items below reorder level`],
    ...(s.expenses == null ? [] : [["Expenses", s.expenses, `of which salaries ${money0(s.salary_expense)}`]]),
  ] : [];

  const trend = (data?.sales_trend || []).map((d) => ({ ...d, day: dayjs(d.day).format("DD MMM"), sales: +d.sales, gross_profit: +d.gross_profit }));
  const areaRows = (data?.area_wise || []).map((a) => ({ ...a, sales: +a.sales, purchases: +a.purchases, gross_profit: +a.gross_profit }));
  const pvs = (data?.purchase_vs_sales || []).map((m) => ({ ...m, purchases: +m.purchases, sales: +m.sales }));

  return (
    <>
      <PageHead title="Dashboard">
        <Segmented value={range} onChange={setRange}
                   options={[{ label: "Today", value: "today" }, { label: "Week", value: "week" }, { label: "Month", value: "month" },
                             { label: "Year", value: "year" }, { label: "Custom", value: "custom" }]} />
        {range === "custom" && <DatePicker.RangePicker format="DD-MM-YYYY" value={custom} onChange={setCustom} />}
        <Tooltip title="Refresh"><Button icon={<ReloadOutlined />} onClick={reload} /></Tooltip>
      </PageHead>

      <Row gutter={[16, 16]}>
        {kpis.map(([t, v, sub]) => (
          <Col xs={24} sm={12} xl={8} xxl={4} key={t}>
            <Card loading={loading} size="small" className="kpi">
              <Statistic title={t} value={money(v)} valueStyle={t.startsWith("Net") ? { color: +v < 0 ? "#dc2626" : "#15803d" } : undefined} />
              <div className="muted" style={{ fontSize: 12 }}>{sub}</div>
            </Card>
          </Col>
        ))}
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} xl={14}>
          <Card title="Sales trend" size="small" loading={loading}>
            {trend.length ? (
              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={trend} margin={{ left: 8, right: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="day" tick={{ fontSize: 11 }} minTickGap={16} />
                  <YAxis tickFormatter={short} tick={{ fontSize: 11 }} width={56} />
                  <RTooltip formatter={(v) => money(v)} />
                  <Legend />
                  <Line type="monotone" dataKey="sales" name="Sales" stroke={C.sales} strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="gross_profit" name="Gross profit" stroke={C.profit} strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            ) : <Empty />}
          </Card>
        </Col>
        <Col xs={24} xl={10}>
          <Card title="Sales by area" size="small" loading={loading}>
            {areaRows.length ? (
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={areaRows} margin={{ left: 8, right: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="code" tick={{ fontSize: 11 }} />
                  <YAxis tickFormatter={short} tick={{ fontSize: 11 }} width={56} />
                  <RTooltip formatter={(v) => money(v)} labelFormatter={(l) => areaRows.find((a) => a.code === l)?.area} />
                  <Legend />
                  <Bar dataKey="sales" name="Sales" fill={C.sales} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="gross_profit" name="Gross profit" fill={C.profit} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : <Empty />}
          </Card>
        </Col>
      </Row>

      <Card title="Sales by channel (door to door · wholesale · online)" size="small" style={{ marginTop: 16 }} loading={loading}>
        <Table rowKey="channel" size="small" pagination={false} dataSource={data?.channel_wise || []}
               columns={[
                 { title: "Channel", dataIndex: "channel", render: (v) => <ChannelTag value={v} /> },
                 { title: "Bills", dataIndex: "bills", align: "right" },
                 { title: "Sales", dataIndex: "sales", align: "right", render: money0 },
                 { title: "Gross profit", dataIndex: "gross_profit", align: "right", render: money0 },
                 { title: "Margin", align: "right", render: (_, r) => (+r.sales ? `${((+r.gross_profit / +r.sales) * 100).toFixed(1)}%` : "—") },
                 { title: "Udhar given", dataIndex: "udhar_given", align: "right", render: money0 },
               ]} />
      </Card>

      <Card title="Area-wise report" size="small" style={{ marginTop: 16 }} loading={loading}
            extra={<Button size="small" icon={<DownloadOutlined />}
                           onClick={() => download("/reports/area-wise", { ...params, export: "csv" }, "area-wise.csv")}>Excel / CSV</Button>}>
        <Table rowKey="area_id" size="small" pagination={false} dataSource={data?.area_wise || []} scroll={{ x: 900 }}
               columns={[
                 { title: "Area", dataIndex: "area" },
                 ...["purchases", "sales", "gross_profit", "udhar_given", "udhar_collected", "udhar_outstanding", "stock_value"].map((k) => ({
                   title: k.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()), dataIndex: k, align: "right", className: "num",
                   render: money0, sorter: (a, b) => a[k] - b[k],
                 })),
                 { title: "Bills", dataIndex: "bills", align: "right" },
               ]} />
      </Card>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} xl={12}>
          <Card title="Top products" size="small" loading={loading}>
            <Table rowKey="product_id" size="small" pagination={false} dataSource={data?.top_products || []}
                   columns={[{ title: "Product", dataIndex: "product" },
                             { title: "Qty", dataIndex: "quantity", align: "right", render: (v, r) => `${qty(v)} ${r.unit}` },
                             { title: "Sales", dataIndex: "sales", align: "right", render: money0 },
                             { title: "Profit", dataIndex: "gross_profit", align: "right", render: money0 }]} />
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card title="Purchases vs sales (monthly)" size="small" loading={loading}>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={pvs}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={short} tick={{ fontSize: 11 }} width={56} />
                <RTooltip formatter={(v) => money(v)} />
                <Legend />
                <Bar dataKey="purchases" name="Purchases" fill={C.purchases} radius={[4, 4, 0, 0]} />
                <Bar dataKey="sales" name="Sales" fill={C.sales} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </Card>
          <Card title="By salesperson" size="small" style={{ marginTop: 16 }} loading={loading}>
            <Table rowKey="user_id" size="small" pagination={false} dataSource={data?.salesperson_wise || []}
                   columns={[{ title: "Name", dataIndex: "salesperson" }, { title: "Role", dataIndex: "role" },
                             { title: "Bills", dataIndex: "bills", align: "right" },
                             { title: "Sales", dataIndex: "sales", align: "right", render: money0 },
                             { title: "Udhar given", dataIndex: "udhar_given", align: "right", render: money0 }]} />
          </Card>
        </Col>
      </Row>
      <Space style={{ marginTop: 12 }} className="muted">
        Net profit = gross profit + stock losses (damage/adjustments/count differences) + approved settlement adjustments − expenses (salaries paid, rent, fuel, ...). See Profit & Loss for the full statement.
      </Space>
    </>
  );
}
