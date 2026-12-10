import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const LEXICON_DIR = resolve(__dirname, "../../data/lexicon");

/** Serves /lexicon/* from data/lexicon in dev and copies it (plus index.json) into the build. */
function lexicon(): Plugin {
  const files = () => readdirSync(LEXICON_DIR).filter((f) => f.endsWith(".sigml"));
  const index = () => JSON.stringify(files().map((f) => f.slice(0, -6)));
  return {
    name: "isl-lexicon",
    configureServer(server) {
      server.middlewares.use("/lexicon", (req, res, next) => {
        const name = decodeURIComponent((req.url ?? "/").split("?")[0].slice(1));
        if (name === "index.json") { res.setHeader("Content-Type", "application/json"); res.end(index()); return; }
        if (!name.endsWith(".sigml") || name.includes("/") || name.includes("..") || !files().includes(name)) return next();
        res.setHeader("Content-Type", "application/xml");
        res.end(readFileSync(resolve(LEXICON_DIR, name)));
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "lexicon/index.json", source: index() });
      for (const f of files()) this.emitFile({ type: "asset", fileName: `lexicon/${f}`, source: readFileSync(resolve(LEXICON_DIR, f)) });
    },
  };
}

export default defineConfig({
  plugins: [react(), lexicon()],
  resolve: {
    alias: {
      "@isl/sigml-core": resolve(__dirname, "../../packages/sigml-core/src/index.ts"),
      "@isl/avatar-three": resolve(__dirname, "../../packages/avatar-three/src/index.ts"),
      "@isl/react": resolve(__dirname, "../../packages/react/src/index.ts"),
    },
  },
  server: { port: 5173 },
  build: { target: "es2022", sourcemap: true, chunkSizeWarningLimit: 1200 },
});
