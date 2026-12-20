// oxlint-disable effecttsgo/node-builtin-import -- Bundler and Metro hooks run before any Effect runtime exists.
// microcode: the build-time rebrand's text rules. Bundler plugins (vitePlugin.ts, babelPlugin.ts,
// metroTransformer.ts) decide where to apply them; this module decides what changes.
import * as NodePath from "node:path";

import {
  CONNECT_PRODUCT_NAME,
  PRODUCT_NAME,
} from "../../../packages/shared/src/productIdentity.ts";

/** Upstream display names and the fork's replacements, keyed by the word after "T3". */
const REPLACEMENTS: Readonly<Record<string, string>> = {
  Code: PRODUCT_NAME,
  Connect: CONNECT_PRODUCT_NAME,
};

// "T3 Code" / "T3 Connect" as whole words. The whitespace may span a line break in JSX text.
// A source that writes the name with an escape (`T3\u0020Code`) never matches: that is the
// way to keep upstream's name on purpose.
const BRAND_PATTERN = /(?<![A-Za-z0-9_])T3(\s+)(Code|Connect)(?![A-Za-z0-9_])/g;

export const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../../..");

/** The identity module states upstream's name on purpose (the attribution line). */
const PRESERVED_MODULES = new Set([
  NodePath.join(REPO_ROOT, "packages/shared/src/productIdentity.ts"),
]);

const SOURCE_EXTENSION = /\.(?:[cm]?[jt]sx?|json)$/;

export function hasBrandText(text: string): boolean {
  BRAND_PATTERN.lastIndex = 0;
  return BRAND_PATTERN.test(text);
}

/**
 * Rewrites upstream's product names in display text. A match that spans a line break keeps its
 * line break so source maps and JSX whitespace collapsing still line up.
 */
export function rewriteBrandText(text: string): string {
  return text.replace(BRAND_PATTERN, (_match, whitespace: string, word: string) => {
    const replacement = REPLACEMENTS[word] ?? PRODUCT_NAME;
    if (!whitespace.includes("\n")) return replacement;
    const space = replacement.indexOf(" ");
    return space === -1
      ? `${whitespace}${replacement}`
      : `${replacement.slice(0, space)}${whitespace}${replacement.slice(space + 1)}`;
  });
}

/** Whether a bundler module id is first-party source the rebrand should read. */
export function shouldRewriteModule(id: string | undefined | null): id is string {
  if (!id || id.startsWith("\0")) return false;
  const file = id.split("?", 1)[0]!;
  if (!NodePath.isAbsolute(file) || !SOURCE_EXTENSION.test(file)) return false;
  const normalized = NodePath.normalize(file);
  if (!normalized.startsWith(REPO_ROOT + NodePath.sep)) return false;
  const relative = normalized.slice(REPO_ROOT.length + 1).split(NodePath.sep);
  if (relative.includes("node_modules") || relative[0] === ".repos") return false;
  return !PRESERVED_MODULES.has(normalized);
}

/** Tests and test runners keep upstream's strings so upstream assertions keep passing. */
export function isTestRun(): boolean {
  return Boolean(process.env.VITEST) || process.env.NODE_ENV === "test";
}
