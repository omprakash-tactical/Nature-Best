import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// Settings come from the project-root .env (API_HOST / API_PORT). Only VITE_* keys could ever reach the
// browser bundle, and we define none — secrets in .env are never exposed to the frontend.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, "..", "");
  const api = `http://${env.API_HOST || "127.0.0.1"}:${env.API_PORT || "8000"}`;
  return {
    plugins: [react()],
    envDir: "..",
    build: {
      chunkSizeWarningLimit: 1200,
      rollupOptions: { output: { manualChunks: { antd: ["antd", "@ant-design/icons"], charts: ["recharts"], react: ["react", "react-dom", "react-router-dom"] } } },
    },
    server: { proxy: { "/api": api } },
    preview: { proxy: { "/api": api } },
  };
});
