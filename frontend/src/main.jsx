import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App as AntApp, ConfigProvider } from "antd";
import enGB from "antd/locale/en_GB";
import dayjs from "dayjs";
import "dayjs/locale/en-gb";
import App from "./App";
import { AuthProvider } from "./auth";
import "./styles.css";

dayjs.locale("en-gb");

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ConfigProvider
      locale={enGB}
      theme={{
        token: { colorPrimary: "#0f766e", borderRadius: 6, fontFamily: "Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif" },
        components: { Menu: { darkItemBg: "transparent", darkSubMenuItemBg: "#0f3f3b", darkItemSelectedBg: "#0f766e" } },
      }}
    >
      <AntApp>
        <BrowserRouter>
          <AuthProvider>
            <App />
          </AuthProvider>
        </BrowserRouter>
      </AntApp>
    </ConfigProvider>
  </React.StrictMode>
);
