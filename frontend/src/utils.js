import { useCallback, useEffect, useState } from "react";
import dayjs from "dayjs";
import api, { errorText } from "./api";
import { message } from "antd";

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const inr0 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const num = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });

export const money = (v) => (v === null || v === undefined || v === "" ? "—" : inr.format(Number(v)));
export const money0 = (v) => (v === null || v === undefined ? "—" : inr0.format(Number(v)));
export const qty = (v) => (v === null || v === undefined ? "—" : num.format(Number(v)));
export const dmy = (v) => (v ? dayjs(v).format("DD-MM-YYYY") : "—");
export const dmyhm = (v) => (v ? dayjs(v).format("DD-MM-YYYY HH:mm") : "—");
export const iso = (d) => (d ? dayjs(d).format("YYYY-MM-DD") : undefined);

/** Paginated list hook for the API's {count, results} lists. */
export function useList(url, params = {}, { pageSize = 25, enabled = true } = {}) {
  const [data, setData] = useState({ count: 0, results: [] });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(pageSize);
  const [loading, setLoading] = useState(false);
  const key = JSON.stringify(params);

  useEffect(() => setPage(1), [key]); // new filters → back to page 1

  const load = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const r = await api.get(url, { params: { ...params, page, page_size: size } });
      setData(r.data);
    } catch (e) {
      message.error(errorText(e));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, key, page, size, enabled]);

  useEffect(() => {
    load();
  }, [load]);

  const pagination = {
    current: page, pageSize: size, total: data.count, showSizeChanger: true,
    showTotal: (t) => `${t} records`,
    onChange: (p, s) => { setPage(p); setSize(s); },
  };
  return { rows: data.results || [], count: data.count, loading, reload: load, pagination };
}

/** Simple GET hook for non-paginated endpoints. */
export function useGet(url, params = {}, deps = []) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const key = JSON.stringify(params);
  const load = useCallback(async () => {
    if (!url) return;
    setLoading(true);
    try {
      const r = await api.get(url, { params });
      setData(r.data);
    } catch (e) {
      message.error(errorText(e));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, key, ...deps]);
  useEffect(() => { load(); }, [load]);
  return { data, loading, reload: load };
}

/** Wraps a save call: shows success/error toasts, returns the response data (or true) on success, null on failure. */
export async function save(fn, okText = "Saved") {
  try {
    const r = await fn();
    if (okText) message.success(okText);
    // DELETE answers 204 with an empty body ("" is falsy, and `??` doesn't replace it), which callers treated as a
    // failure and skipped reloading the list. Success must always be truthy.
    return r?.data || true;
  } catch (e) {
    message.error(errorText(e), 6);
    return null;
  }
}

export const STATUS_COLORS = {
  ACTIVE: "green", IN_REPAIR: "gold", DAMAGED: "red", LOST: "volcano", DISPOSED: "default",
  DRAFT: "default", SUBMITTED: "blue", APPROVED: "green",
  PAID: "green", PARTIAL: "gold", UNPAID: "red",
  CASH: "green", UPI: "cyan", BANK: "blue", UDHAR: "red", MIXED: "orange",
};
