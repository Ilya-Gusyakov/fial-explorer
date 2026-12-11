import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Tauri dev server: the Rust window loads `devUrl` from tauri.conf.json, so the
// port is fixed and must not drift. `clearScreen: false` keeps cargo diagnostics
// visible while the dev server runs.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
