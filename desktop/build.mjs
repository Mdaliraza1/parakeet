// Bundles the main process and the preload scripts. Vite builds the windows.
import { build } from "esbuild";

await build({
  entryPoints: {
    main: "src/main/index.ts",
    "preload-overlay": "src/preload/overlay.ts",
    "preload-notes": "src/preload/notes.ts",
  },
  outdir: "dist/app",
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  external: ["electron"],
});
