import { useEffect } from "react";
import { useParams } from "react-router-dom";
import { Button, Spin } from "antd";
import { PrinterOutlined } from "@ant-design/icons";
import { dmy, money, qty, useGet } from "../utils";

export default function Invoice() {
  const { id } = useParams();
  const { data: s } = useGet(`/sales/${id}`);
  useEffect(() => { if (s) document.title = s.invoice_number; }, [s]);
  if (!s) return <div style={{ padding: 40, textAlign: "center" }}><Spin /></div>;
  return (
    <div style={{ padding: 16 }}>
      <div className="no-print" style={{ textAlign: "center", marginBottom: 12 }}>
        <Button type="primary" icon={<PrinterOutlined />} onClick={() => window.print()}>Print</Button>
      </div>
      <div className="invoice">
        <div style={{ display: "flex", justifyContent: "space-between" }}>
          <div>
            <h2 style={{ margin: 0 }}>Tax Invoice / Bill</h2>
            <div className="muted">{s.area_name}</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div><b>{s.invoice_number}</b></div>
            <div>Date: {dmy(s.sale_date)}</div>
            {s.order_ref && <div>Order ref: {s.order_ref}</div>}
            <div className="muted">{s.channel_name} sale</div>
          </div>
        </div>
        <hr />
        <div style={{ marginBottom: 12 }}>
          <b>Bill to:</b> {s.customer_name}{s.customer_phone ? ` · ${s.customer_phone}` : ""}
          {s.customer_address && <div className="muted">{s.customer_address}</div>}
          {s.customer_gstin && <div className="muted">GSTIN: {s.customer_gstin}</div>}
        </div>
        <table>
          <thead><tr><th>#</th><th>Item</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Discount</th><th className="r">Amount</th></tr></thead>
          <tbody>
            {s.items.map((it, i) => (
              <tr key={it.id}><td>{i + 1}</td><td>{it.product_name}</td><td className="r">{qty(it.quantity)} {it.unit}</td>
                <td className="r">{money(it.selling_rate)}</td><td className="r">{+it.discount ? money(it.discount) : ""}</td><td className="r">{money(it.line_total)}</td></tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td colSpan={5} className="r"><b>Total</b></td><td className="r"><b>{money(s.grand_total)}</b></td></tr>
            <tr><td colSpan={5} className="r">Received</td><td className="r">{money(s.amount_paid)}</td></tr>
            {+s.udhar_amount > 0 && <tr><td colSpan={5} className="r">Udhar (credit) on this bill</td><td className="r">{money(s.udhar_amount)}</td></tr>}
            {s.customer_balance !== undefined && <tr><td colSpan={5} className="r">Total udhar due</td><td className="r">{money(s.customer_balance)}</td></tr>}
          </tfoot>
        </table>
        <p className="muted" style={{ marginTop: 24 }}>Served by {s.salesperson_name}. Thank you!</p>
      </div>
    </div>
  );
}
