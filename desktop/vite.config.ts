import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

const here = import.meta.dirname;
const web = resolve(here, "../web");

export default defineConfig({
  root: resolve(here, "src/renderer"),
  publicDir: resolve(web, "public"), // the audio worklet is shared with the web app
  plugins: [react()],
  resolve: {
    alias: { "@web": resolve(web, "src") },
    // Files in ../web/src use the packages installed here.
    dedupe: ["react", "react-dom", "react-markdown", "react-router-dom"],
  },
  build: {
    outDir: resolve(here, "dist/app/renderer"),
    emptyOutDir: true,
    rolldownOptions: {
      input: [resolve(here, "src/renderer/overlay.html"), resolve(here, "src/renderer/notes.html")],
    },
  },
  test: { root: here },
});
