import axios from "axios";

// Tokens live in sessionStorage (cleared when the tab closes). Access tokens are short-lived (15 min)
// and refreshed automatically; each refresh token works only once (rotation on the server).
const KEY = "areasales.tokens";

export const tokens = {
  get: () => JSON.parse(sessionStorage.getItem(KEY) || "null"),
  set: (t) => sessionStorage.setItem(KEY, JSON.stringify(t)),
  clear: () => sessionStorage.removeItem(KEY),
};

const api = axios.create({ baseURL: "/api/v1", timeout: 30000 });

api.interceptors.request.use((config) => {
  const t = tokens.get();
  if (t?.access) config.headers.Authorization = `Bearer ${t.access}`;
  return config;
});

let refreshing = null;
let onLogout = () => {};
export const setLogoutHandler = (fn) => (onLogout = fn);

api.interceptors.response.use(
  (r) => r,
  async (error) => {
    const { response, config } = error;
    const t = tokens.get();
    if (response?.status === 401 && t?.refresh && !config._retried && !/^\/auth\/(login|refresh)/.test(config.url)) {
      config._retried = true;
      try {
        refreshing =
          refreshing ||
          axios.post("/api/v1/auth/refresh", { refresh: t.refresh }).then((r) => {
            tokens.set({ ...t, ...r.data });
            return r.data;
          });
        await refreshing;
        return api(config);
      } catch {
        tokens.clear();
        onLogout();
      } finally {
        refreshing = null;
      }
    } else if (response?.status === 401 && !config.url.startsWith("/auth/login")) {
      tokens.clear();
      onLogout();
    }
    return Promise.reject(error);
  }
);

/** Turns any API error into one readable line. */
export function errorText(err) {
  const d = err?.response?.data;
  if (!d) return err?.message || "Network error";
  if (typeof d === "string") return d.slice(0, 200);
  if (Array.isArray(d)) return d.join(" ");
  if (d.detail) return typeof d.detail === "string" ? d.detail : JSON.stringify(d.detail);
  return Object.entries(d)
    .map(([k, v]) => `${k === "non_field_errors" ? "" : k + ": "}${Array.isArray(v) ? v.join(" ") : typeof v === "object" ? JSON.stringify(v) : v}`)
    .join(" · ");
}

export async function download(url, params, filename) {
  const r = await api.get(url, { params, responseType: "blob" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(r.data);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

export default api;
