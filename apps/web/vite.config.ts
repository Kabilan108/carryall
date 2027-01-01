import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const {
  CARRYALL_DEV_HOST: host = "127.0.0.1",
  CARRYALL_DEV_PORT: port = "8346",
  CARRYALL_DEV_SERVER: target = "http://127.0.0.1:8347",
} = process.env;

const server = { changeOrigin: true, target, xfwd: host !== "127.0.0.1" };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    allowedHosts: [".ts.net"],
    host,
    port: Number(port),
    proxy: {
      "/api": server,
      "/f/": server,
      "^/(?:i/)?[\\w-]+/latest$": server,
    },
    strictPort: true,
  },
});
