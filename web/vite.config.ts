import fs from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const ROOT_DIR = path.resolve(__dirname, "..");
const DIST_DIR = path.resolve(ROOT_DIR, "dist");

function copyRecursive(src: string, dst: string) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dst, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

function copyCognizantStaticPlugin() {
  const pathsToCopy = [
    "runtime",
    "bridge",
    ".well-known",
    "agent-manifest.json",
    "agent-mcp.json",
    "agentroot.network.json",
    "agentroot.hocon",
    "links.json",
    "site-actions.js",
    "site.js",
    "favicon.svg",
    "_headers",
    "vercel.json",
    ".nojekyll",
    "LICENSE",
    "NOTICE",
    "src/app-state.mjs",
    "src/probe-engine.mjs",
    "src/diff-engine.mjs",
    "src/graph-layout.mjs",
    "src/patch-gen.mjs",
    "src/ui/format.mjs",
    "src/ui/store.mjs",
    "src/ui/theme-init.js",
  ];
  return {
    name: "copy-cognizant-static",
    closeBundle() {
      for (const rel of pathsToCopy) {
        copyRecursive(path.join(ROOT_DIR, rel), path.join(DIST_DIR, rel));
      }
      const indexHtml = path.join(DIST_DIR, "index.html");
      if (fs.existsSync(indexHtml)) {
        let html = fs.readFileSync(indexHtml, "utf8");
        if (!html.includes("./src/ui/theme-init.js")) {
          html = html.replace("</head>", '    <script src="./src/ui/theme-init.js"></script>\n  </head>');
        }
        if (!html.includes("./site.js")) {
          html = html.replace("</body>", '    <script type="module" src="./site.js"></script>\n  </body>');
        }
        fs.writeFileSync(indexHtml, html, "utf8");
      }
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss(), copyCognizantStaticPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@engine": path.resolve(ROOT_DIR, "./src"),
    },
  },
  server: {
    fs: {
      allow: [ROOT_DIR],
    },
  },
  build: {
    outDir: DIST_DIR,
    emptyOutDir: true,
    sourcemap: false,
  },
});
