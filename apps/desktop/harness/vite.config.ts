import { defineConfig } from "vite";
import { fileURLToPath, URL } from "node:url";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export default defineConfig({
  root: here("."),
  resolve: {
    alias: [
      { find: "@app/composition/app", replacement: here("./stub-app.ts") },
      { find: "@app", replacement: here("../src") },
    ],
  },
  server: { port: 1500, strictPort: true, fs: { strict: false } },
});
