#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot build check with no Effect runtime; runs directly under Node.
// microcode: fails when shipped JS still loads a workspace package at runtime. Packaged apps and
// CLI archives carry no workspace node_modules, so such a require only works in dev.
//   node scripts/fork/check-bundle-requires.ts dir [dir ...]
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const WORKSPACE_SCOPE = "@t3tools/";
const SCRIPT_EXTENSIONS = new Set([".js", ".cjs", ".mjs"]);
const RUNTIME_LOAD = new RegExp(
  String.raw`(?:\brequire\(\s*|\bimport\(\s*|\bfrom\s*|\bimport\s+)["'](${WORKSPACE_SCOPE.replace("/", "\\/")}[^"']+)["']`,
  "g",
);

function* scriptFiles(directory: string): Generator<string> {
  for (const entry of NodeFS.readdirSync(directory, { withFileTypes: true })) {
    const path = NodePath.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") yield* scriptFiles(path);
    } else if (SCRIPT_EXTENSIONS.has(NodePath.extname(entry.name))) {
      yield path;
    }
  }
}

const directories = process.argv.slice(2);
if (directories.length === 0) {
  console.error("usage: check-bundle-requires.ts dir [dir ...]");
  process.exit(2);
}

const hits: string[] = [];
for (const directory of directories) {
  if (!NodeFS.existsSync(directory)) {
    console.error(`missing build output: ${directory}`);
    process.exit(2);
  }
  for (const file of scriptFiles(directory)) {
    for (const match of NodeFS.readFileSync(file, "utf8").matchAll(RUNTIME_LOAD)) {
      hits.push(`${file}: ${match[1]}`);
    }
  }
}

if (hits.length > 0) {
  console.error("Shipped JS loads workspace packages it cannot resolve once packaged:");
  for (const hit of hits) console.error(`  ${hit}`);
  console.error("Bundle them in that entry's pack config (deps.alwaysBundle).");
  process.exit(1);
}
console.log(`No workspace package loads in ${directories.join(", ")}.`);
