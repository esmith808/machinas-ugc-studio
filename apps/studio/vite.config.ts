import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const STUDIO_ORIGIN = process.env.STUDIO_ORIGIN ?? "http://127.0.0.1:7777";

// Builds into ./dist, which `os studio ui` serves. In dev, /api is proxied to a running
// `os studio ui`; Host and Origin are rewritten so the server's localhost guards pass.
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
  },
  server: {
    host: "127.0.0.1",
    port: 5174,
    proxy: {
      "/api": {
        target: STUDIO_ORIGIN,
        changeOrigin: true,
        configure(proxy) {
          proxy.on("proxyReq", (req) => {
            if (req.getHeader("origin")) req.setHeader("origin", STUDIO_ORIGIN);
          });
        },
      },
    },
  },
});
