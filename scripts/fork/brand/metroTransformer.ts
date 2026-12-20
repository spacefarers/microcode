// oxlint-disable effecttsgo/node-builtin-import -- Bundler and Metro hooks run before any Effect runtime exists.
// microcode: Metro hands JSON modules (the GT translation catalogs) to its worker without Babel,
// so this wrapper rebrands them before delegating to the transformer it wraps. JS goes through
// babelPlugin.ts instead.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

import { REPO_ROOT, isForkAuthoredModule, shouldRewriteModule } from "./brandText.ts";
import { rewriteBrandInJson } from "./catalog.ts";

const require = NodeModule.createRequire(import.meta.url);
const CONFIG_KEY = "microcodeBrand";

interface MetroTransformer {
  transform(
    config: TransformerConfig,
    projectRoot: string,
    filename: string,
    data: Buffer,
    options: unknown,
  ): Promise<unknown>;
  getCacheKey?(config: TransformerConfig, options?: unknown): string;
}
interface TransformerConfig {
  [CONFIG_KEY]?: { upstreamTransformerPath: string };
  [key: string]: unknown;
}
interface MetroConfig {
  transformerPath?: string;
  transformer?: TransformerConfig;
  [key: string]: unknown;
}

function upstream(config: TransformerConfig): MetroTransformer {
  const path = config[CONFIG_KEY]?.upstreamTransformerPath;
  if (!path) {
    throw new Error("withMicrocodeBrandTransformer did not record the wrapped transformer.");
  }
  return require(path) as MetroTransformer;
}

export function transform(
  config: TransformerConfig,
  projectRoot: string,
  filename: string,
  data: Buffer,
  options: unknown,
): Promise<unknown> {
  const absolute = NodePath.resolve(projectRoot, filename);
  const rewritten =
    filename.endsWith(".json") && shouldRewriteModule(absolute)
      ? Buffer.from(
          rewriteBrandInJson(absolute, data.toString("utf8"), {
            cliCommand: !isForkAuthoredModule(absolute),
          }),
          "utf8",
        )
      : data;
  return upstream(config).transform(config, projectRoot, filename, rewritten, options);
}

const BRAND_SOURCES = [
  "scripts/fork/brand/brandText.ts",
  "scripts/fork/brand/babelPlugin.ts",
  "scripts/fork/brand/catalog.ts",
  "scripts/fork/brand/cliCommandText.ts",
  "scripts/fork/brand/metroTransformer.ts",
  "packages/shared/src/productIdentity.ts",
  // The CLI command rule reads its subcommand names from here.
  "apps/server/src/binCli.ts",
];

/** Metro caches transforms; a change to the rebrand or the product name must invalidate them. */
export function getCacheKey(config: TransformerConfig, options?: unknown): string {
  const hash = NodeCrypto.createHash("sha1");
  for (const source of BRAND_SOURCES) {
    hash.update(NodeFS.readFileSync(NodePath.join(REPO_ROOT, source)));
  }
  hash.update(upstream(config).getCacheKey?.(config, options) ?? "");
  return hash.digest("hex");
}

/** Wraps a finished Metro config's transformer. */
export function withMicrocodeBrandTransformer<T extends MetroConfig>(config: T): T {
  if (!config.transformerPath) throw new Error("Metro config has no transformerPath to wrap.");
  return {
    ...config,
    transformerPath: import.meta.filename,
    transformer: {
      ...config.transformer,
      [CONFIG_KEY]: { upstreamTransformerPath: config.transformerPath },
    },
  };
}
