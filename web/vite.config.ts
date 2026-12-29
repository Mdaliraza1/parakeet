import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    // File events do not cross the Windows bind mount, so poll when running in Docker.
    watch: process.env.API_URL ? { usePolling: true, interval: 500 } : undefined,
    proxy: { "/api": process.env.API_URL ?? "http://localhost:8000" },
  },
});
