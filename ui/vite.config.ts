import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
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
  // The hidden plugin sandbox loads its own static page; both entries land in
  // dist/ so the custom-protocol build serves plugin-sandbox.html too.
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        sandbox: fileURLToPath(new URL("./plugin-sandbox.html", import.meta.url)),
      },
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
