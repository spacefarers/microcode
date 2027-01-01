// oxlint-disable effecttsgo/node-builtin-import -- Bundler and Metro hooks run before any Effect runtime exists.
// microcode: the build-time rebrand's text rules. Bundler plugins (vitePlugin.ts, babelPlugin.ts,
// metroTransformer.ts) decide where to apply them; this module decides what changes.
import * as NodePath from "node:path";

import {
  CONNECT_PRODUCT_NAME,
  PRODUCT_NAME,
} from "../../../packages/shared/src/productIdentity.ts";
import { hasCliCommandText, rewriteCliCommandText } from "./cliCommandText.ts";

/** Opt-in rules beyond the product names. */
export interface BrandRewriteOptions {
  /** Also rename the CLI command (`t3 up` -> CLI_COMMAND); for bundles that print CLI hints. */
  readonly cliCommand?: boolean;
}

/** Upstream display names and the fork's replacements, keyed by the word after "T3". */
const REPLACEMENTS: Readonly<Record<string, string>> = {
  Code: PRODUCT_NAME,
  Connect: CONNECT_PRODUCT_NAME,
};

// "T3 Code" / "T3 Connect" as whole words. The whitespace may span a line break in JSX text.
// A source that writes the name with an escape (`T3\u0020Code`) never matches: that is the
// way to keep upstream's name on purpose. A `\n`, `\r` or `\t` escape before the name is a boundary.
const BRAND_PATTERN = /(?:(?<![A-Za-z0-9_])|(?<=\\[nrt]))T3(\s+)(Code|Connect)(?![A-Za-z0-9_])/g;
// Upstream also calls its product a bare "T3" in prose: "T3's browser", "the T3 server", "Start T3
// to finish". Only a possessive or a following lowercase word counts, so "T3 Chat" (another
// product), `= T3;` in sample code, header names (`T3-Link`) and env vars stay as written.
const BARE_NAME_PATTERN = /(?:(?<![\w!./@$-])|(?<=\\[nrt]))T3(?=['’]s(?![A-Za-z])|[ \t]+[a-z])/g;

/**
 * A template piece that is only `name@` right before the last interpolation is a package spec
 * (`npm view t3@${spec}`, `${runner} t3@${version}`), not a CLI release named in a sentence.
 */
export function isPackageSpecPiece(piece: string, nextPiece: string | undefined): boolean {
  return nextPiece === "" && /^\s*[\w.-]+@$/.test(piece);
}

export const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../../..");

/** The identity module states upstream's name on purpose (the attribution line). */
const PRESERVED_MODULES = new Set([
  NodePath.join(REPO_ROOT, "packages/shared/src/productIdentity.ts"),
]);

const SOURCE_EXTENSION = /\.(?:[cm]?[jt]sx?|json)$/;

export function hasBrandText(text: string, options: BrandRewriteOptions = {}): boolean {
  BRAND_PATTERN.lastIndex = 0;
  BARE_NAME_PATTERN.lastIndex = 0;
  return (
    BRAND_PATTERN.test(text) ||
    BARE_NAME_PATTERN.test(text) ||
    (options.cliCommand === true && hasCliCommandText(text))
  );
}

/**
 * Rewrites upstream's product names in display text. A match that spans a line break keeps its
 * line break so source maps and JSX whitespace collapsing still line up.
 */
export function rewriteBrandText(text: string, options: BrandRewriteOptions = {}): string {
  const branded = options.cliCommand === true ? rewriteCliCommandText(text) : text;
  return branded
    .replace(BRAND_PATTERN, (_match, whitespace: string, word: string) => {
      const replacement = REPLACEMENTS[word] ?? PRODUCT_NAME;
      if (!whitespace.includes("\n")) return replacement;
      const space = replacement.indexOf(" ");
      return space === -1
        ? `${whitespace}${replacement}`
        : `${replacement.slice(0, space)}${whitespace}${replacement.slice(space + 1)}`;
    })
    .replace(BARE_NAME_PATTERN, PRODUCT_NAME);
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

/** Fork-authored modules (a `fork` folder) name CLI_COMMAND themselves; a `t3` there is upstream's. */
export function isForkAuthoredModule(id: string): boolean {
  const file = NodePath.normalize(id.split("?", 1)[0]!);
  if (!file.startsWith(REPO_ROOT + NodePath.sep)) return false;
  return file
    .slice(REPO_ROOT.length + 1)
    .split(NodePath.sep)
    .includes("fork");
}

/** Tests and test runners keep upstream's strings so upstream assertions keep passing. */
export function isTestRun(): boolean {
  return Boolean(process.env.VITEST) || process.env.NODE_ENV === "test";
}

/** Embedded pages and scripts reach a bundle as text, past the module rewrite. */
export function rewriteRawAsset(text: string): string {
  return isTestRun() ? text : rewriteBrandText(text);
}
