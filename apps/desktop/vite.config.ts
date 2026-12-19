import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { marginaliaClipBridgePlugin } from "./vite-clip-bridge";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), marginaliaClipBridgePlugin()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || "127.0.0.1",
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
});
