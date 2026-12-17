import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The Control Tower is a read-only observatory. In development it proxies /api to the
// factory's local observatory server (`uv run factory ui`), which only reads run artifacts.
export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:8765" },
  },
  // No inlined data: URIs: the observatory serves a strict CSP (default-src 'self').
  build: { outDir: "dist", sourcemap: false, assetsInlineLimit: 0 },
});
