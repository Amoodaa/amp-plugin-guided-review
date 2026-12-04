import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import stylex from "@stylexjs/unplugin";

// The redesigned web UI: its own page and build, served by the unchanged prologue-server with
// `--dist dist-redesign`.
export default defineConfig({
  root: "redesign",
  plugins: [stylex.vite(), react()],
  worker: { format: "es" },
  build: { outDir: "../dist-redesign", emptyOutDir: true, chunkSizeWarningLimit: 800 },
});
