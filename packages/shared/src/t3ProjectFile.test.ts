import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { buildT3ProjectFileJsonSchema, T3ProjectFileFromJson } from "./t3ProjectFile.ts"; // microcode

const decodeJson = Schema.decodeUnknownSync(T3ProjectFileFromJson);

describe("T3ProjectFileFromJson", () => {
  it("decodes lenient JSONC with comments and trailing commas", () => {
    const decoded = decodeJson(`{
      // team scripts
      "iconPath": "assets/logo.svg",
      "scripts": [
        { "name": "Dev", "command": "pnpm dev", "stopOnSettle": true, },
      ],
      "deployTargets": {
        "staging": {
          "type": "workflow",
          "workflow": "deploy-staging.yml",
          "branch": "main",
          "excludeEvents": ["workflow_dispatch"],
          "finalizerJob": "Finalize staging / finalize",
        },
        "prod": {
          "type": "tag",
          "tag": "release-live",
        },
      },
    }`);

    expect(decoded.iconPath).toBe("assets/logo.svg");
    expect(decoded.scripts?.[0]).toEqual({ name: "Dev", command: "pnpm dev", stopOnSettle: true });
    expect(decoded.deployTargets?.staging).toEqual({
      type: "workflow",
      workflow: "deploy-staging.yml",
      branch: "main",
      excludeEvents: ["workflow_dispatch"],
      finalizerJob: "Finalize staging / finalize",
    });
    expect(decoded.deployTargets?.prod).toEqual({ type: "tag", tag: "release-live" });

    // microcode: ensure JSON Schema generation stays valid with deployTargets
    const schema = buildT3ProjectFileJsonSchema();
    expect(schema.properties).toHaveProperty("deployTargets");
  });
});
