import { useEffect, useState } from "react";
import { Select, Tag } from "antd";
import api from "../api";
import { useAuth } from "../auth";
import { STATUS_COLORS } from "../utils";

export function PageHead({ title, extra, children }) {
  return (
    <div className="page-head">
      <h2>{title}</h2>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{extra}{children}</div>
    </div>
  );
}

export const StatusTag = ({ value }) => <Tag color={STATUS_COLORS[value] || "default"}>{String(value).replace("_", " ")}</Tag>;

/** Area dropdown limited to the logged-in user's areas. */
export function AreaSelect(props) {
  const { areas } = useAuth();
  return <Select placeholder="Select area" options={areas.map((a) => ({ value: a.id, label: `${a.name} (${a.code})` }))} {...props} />;
}

/** Searchable dropdown backed by an API list endpoint. */
export function RemoteSelect({ url, params = {}, labelOf, valueKey = "id", searchable = true, ...props }) {
  const [opts, setOpts] = useState([]);
  const [q, setQ] = useState("");
  const key = JSON.stringify(params);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      api.get(url, { params: { ...params, search: q || undefined, page_size: 50 } }).then((r) => {
        if (!live) return;
        const rows = Array.isArray(r.data) ? r.data : r.data.results;
        setOpts(rows.map((x) => ({ value: x[valueKey], label: labelOf(x), row: x })));
      }).catch(() => {});
    }, 250);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, key, q]);
  return (
    <Select showSearch={searchable} filterOption={false} onSearch={setQ} options={opts}
            notFoundContent="No matches" allowClear {...props}
            onChange={(v, o) => props.onChange?.(v, o)} />
  );
}

export const ProductSelect = (p) => (
  <RemoteSelect url="/products" params={{ is_active: true }} labelOf={(x) => `${x.name} · ${x.sku}`} placeholder="Product" {...p} />
);
export const CustomerSelect = ({ areaId, type, ...p }) => (
  <RemoteSelect url="/customers" params={{ is_active: true, ...(areaId ? { area: areaId } : {}), ...(type ? { type } : {}) }}
                labelOf={(x) => `${x.name} · ${x.phone}${x.customer_type === "WHOLESALE" ? " · wholesale" : ""}`} placeholder="Customer" {...p} />
);
export const DistributorSelect = (p) => (
  <RemoteSelect url="/distributors" params={{ is_active: true }} labelOf={(x) => `${x.name} · ${String(x.supplier_type || "").toLowerCase()}`} placeholder="Distributor / manufacturer / supplier" {...p} />
);
export const UserSelect = (p) => (
  <RemoteSelect url="/users" params={{ is_active: true }} labelOf={(x) => `${x.full_name} (${x.role_name})`} placeholder="User" {...p} />
);
