import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import api, { setLogoutHandler, tokens } from "./api";

const AuthCtx = createContext(null);
const AREA_KEY = "areasales.area";

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [area, setAreaState] = useState(() => localStorage.getItem(AREA_KEY) || "all");

  const logout = useCallback(async () => {
    const t = tokens.get();
    if (t?.refresh) api.post("/auth/logout", { refresh: t.refresh }).catch(() => {});
    tokens.clear();
    setUser(null);
  }, []);

  useEffect(() => {
    setLogoutHandler(() => setUser(null));
    if (!tokens.get()) return setLoading(false);
    api.get("/auth/me").then((r) => setUser(r.data)).catch(() => tokens.clear()).finally(() => setLoading(false));
  }, []);

  const login = async (username, password) => {
    const r = await api.post("/auth/login", { username, password });
    tokens.set({ access: r.data.access, refresh: r.data.refresh });
    setUser(r.data.user);
    return r.data.user;
  };

  const setArea = (a) => {
    localStorage.setItem(AREA_KEY, String(a));
    setAreaState(String(a));
  };

  const value = useMemo(() => {
    const perms = new Set(user?.permissions || []);
    const areas = user?.areas || [];
    // if the saved area is no longer allowed, fall back to "all my areas"
    const validArea = area === "all" || areas.some((a) => String(a.id) === area) ? area : "all";
    return {
      user, loading, login, logout, areas,
      area: validArea, setArea,
      areaParam: validArea === "all" ? {} : { area: validArea },
      can: (module, ...actions) => actions.some((a) => perms.has(`${module}.${a}`)),
      isAdmin: user?.role === "ADMIN",
    };
  }, [user, loading, area, logout]);

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);
