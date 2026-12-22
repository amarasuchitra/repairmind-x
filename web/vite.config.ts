import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // The token server runs on :8000 during development.
    // xfwd tells it which device a request really came from: laptop access answers only to this computer.
    proxy: { "/api": { target: "http://localhost:8000", changeOrigin: true, xfwd: true } },
  },
});
