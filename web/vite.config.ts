import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { themeScript } from "./src/components/themeScript";

// The pre-paint theme script comes from the module the theme setting uses, so it applies the stored choice
// exactly as that does. index.html is static, so it is injected here, ahead of everything else.
const prePaintTheme = (): Plugin => ({
  name: "kestrel-pre-paint-theme",
  transformIndexHtml: () => [
    {
      tag: "script",
      children: themeScript("kestrel.theme"),
      injectTo: "head-prepend",
    },
  ],
});

// The built index.html uses relative asset URLs and a <base href> that the
// server rewrites to KESTREL_BASE_URL, so the same build works under any prefix.
export default defineConfig({
  base: "./",
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // The server's API contract, which the client is typed from.
      "@contract": fileURLToPath(
        new URL("../server/src/api/contract", import.meta.url),
      ),
    },
  },
  plugins: [react(), tailwindcss(), prePaintTheme()],
  build: {
    rolldownOptions: {
      output: {
        // Vendor code is split out by library: it changes far less often than the app, so a browser that cached it keeps
        // it across releases.
        codeSplitting: {
          groups: [
            {
              name: "react",
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 30,
            },
            {
              name: "icons",
              test: /node_modules[\\/]lucide-react[\\/]/,
              priority: 15,
            },
            {
              name: "query",
              test: /node_modules[\\/]@tanstack[\\/]/,
              priority: 10,
            },
            {
              name: "shared",
              test: /src[\\/](api|layout|ui|filter|display|grabs|fuzzy|selection)/,
              minShareCount: 2,
              priority: 5,
            },
          ],
        },
      },
    },
  },
  server: {
    // `bun run dev:api` runs the server on 7676.
    // Host is left as the browser sent it, so that it matches Origin, which the server checks on writes.
    proxy: {
      "/api": { target: "http://localhost:7676", changeOrigin: false },
      "/ping": { target: "http://localhost:7676", changeOrigin: false },
    },
  },
});
