#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import -- A one-shot release helper with no Effect runtime; runs directly under Node.
// microcode: writes the t3.json JSON Schema into a web build, so the hosted app serves it at
// T3_PROJECT_FILE_SCHEMA_URL. Upstream serves it from apps/marketing, which the fork does not deploy.
//
//   node scripts/fork/write-project-schema.ts <web dist dir>
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { buildT3ProjectFileJsonSchema } from "@t3tools/shared/t3ProjectFile";

import { rewriteBrandText } from "./brand/brandText.ts";

const distDir = process.argv[2];
if (!distDir) throw new Error("Usage: write-project-schema.ts <web dist dir>");

const out = NodePath.join(distDir, "schema", "t3.json");
NodeFS.mkdirSync(NodePath.dirname(out), { recursive: true });
// Schema descriptions are upstream copy; apply the same rename the app bundles get.
NodeFS.writeFileSync(
  out,
  `${rewriteBrandText(JSON.stringify(buildT3ProjectFileJsonSchema(), null, 2))}\n`,
);
