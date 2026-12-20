// Bundles the self-hosted Node relay (src/node/main.ts) into dist-node/relay.mjs, with every
// dependency inlined so the VM needs only Node and the migrations folder copied beside it.
import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: { relay: "../src/node/main.ts" },
    outDir: "../dist-node",
    platform: "node",
    format: "esm",
    target: "node24",
    clean: true,
    sourcemap: true,
    outputOptions: { codeSplitting: false, keepNames: true },
    deps: { alwaysBundle: () => true, onlyBundle: false },
    copy: [{ from: "../migrations/postgres", to: "../dist-node/migrations" }],
  },
});
