import { specs, templateIds, type TemplateUI } from "../src/catalog";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  define: {
    __TEMPLATE_UI__: JSON.stringify(
      Object.fromEntries(
        templateIds.map((id) => {
          const { name, icon, login, theme } = specs[id];
          const ui: TemplateUI = { name, icon, login, theme };
          const capture = existsSync(
            new URL("./public/" + id + ".png", import.meta.url),
          );
          return [id, { ...ui, capture }];
        }),
      ),
    ),
  },
  plugins: [react(), tailwindcss()],
  build: { outDir: "../dist/web", emptyOutDir: true },
});
