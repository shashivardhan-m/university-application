import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// This configuration is intentionally self-contained inside `standalone/`.
// Scripts pass --config vite.config.ts so Vite/Vitest can never walk up and
// load the Cloudflare/Vinext configuration that lives in the repository root.
export default defineConfig({
  root: here("./"),
  envDir: here("./"),
  cacheDir: here("./node_modules/.vite"),
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: false,
  },
  preview: {
    port: 4173,
    strictPort: false,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/@supabase/")) return "supabase";
          if (id.includes("node_modules/react-dom/") || id.includes("node_modules/react/")) return "react";
          if (id.includes("node_modules/lucide-react/")) return "icons";
          if (id.includes("node_modules/zod/")) return "validation";
          return undefined;
        },
      },
    },
  },
  test: {
    root: here("./"),
    environment: "jsdom",
    globals: false,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    exclude: ["node_modules", "dist", "e2e"],
    css: false,
    restoreMocks: true,
    clearMocks: true,
    testTimeout: 15000,
  },
});
