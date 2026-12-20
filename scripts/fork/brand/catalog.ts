// oxlint-disable effecttsgo/node-builtin-import -- Bundler and Metro hooks run before any Effect runtime exists.
// microcode: rebrands GT translation catalogs. Renaming a catalog's text is not enough: a message
// written as a plain call (`msg("Restart T3 Code")`) is hashed at runtime from its source text,
// which the rebrand changed, so the catalog also gets each such entry under the rebranded hash.
// Tagged templates carry a build-time `$_hash` of upstream's text and keep using the original key.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

import {
  CLI_COMMAND,
  CONNECT_PRODUCT_NAME,
  PRODUCT_NAME,
} from "../../../packages/shared/src/productIdentity.ts";
import {
  type BrandRewriteOptions,
  REPO_ROOT,
  hasBrandText,
  rewriteBrandText,
} from "./brandText.ts";
import { UPSTREAM_CLI_COMMAND } from "./cliCommandText.ts";

interface GtProject {
  /** Matches a catalog path; group 1 is the locale. */
  readonly catalogPattern: RegExp;
  readonly defaultLocale: string;
  readonly sourceCatalogPath: string;
}

type HashSource = (input: { source: unknown; dataFormat: "MESSAGE_TREE" }) => string;

const GT_CONFIG_FILE = "gt.config.json";
const LOCALE_PLACEHOLDER = "[locale]";

// The hash GT's runtime keys catalogs by. Resolved through gt-i18n, the runtime the apps share,
// so it always matches the installed version.
let hashSourceCache: HashSource | undefined;
function hashSource(): HashSource {
  if (hashSourceCache) return hashSourceCache;
  const sharedRequire = NodeModule.createRequire(
    NodePath.join(REPO_ROOT, "packages/shared/package.json"),
  );
  const gtRequire = NodeModule.createRequire(sharedRequire.resolve("gt-i18n"));
  hashSourceCache = (gtRequire("generaltranslation/id") as { hashSource: HashSource }).hashSource;
  return hashSourceCache;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const projects = new Map<string, GtProject | null>();
function readProject(directory: string): GtProject | null {
  const cached = projects.get(directory);
  if (cached !== undefined) return cached;
  let project: GtProject | null = null;
  const configPath = NodePath.join(directory, GT_CONFIG_FILE);
  if (NodeFS.existsSync(configPath)) {
    const config = JSON.parse(NodeFS.readFileSync(configPath, "utf8")) as {
      defaultLocale?: string;
      files?: { gt?: { output?: string } };
    };
    const output = config.files?.gt?.output;
    if (config.defaultLocale && output?.includes(LOCALE_PLACEHOLDER)) {
      const absolute = NodePath.join(directory, output);
      project = {
        catalogPattern: new RegExp(
          `^${absolute.split(LOCALE_PLACEHOLDER).map(escapeRegExp).join("([^/\\\\]+)")}$`,
        ),
        defaultLocale: config.defaultLocale,
        sourceCatalogPath: absolute.replaceAll(LOCALE_PLACEHOLDER, config.defaultLocale),
      };
    }
  }
  projects.set(directory, project);
  return project;
}

/** The GT project whose catalog `file` is, found through the nearest gt.config.json. */
function projectForCatalog(file: string): GtProject | null {
  for (let directory = NodePath.dirname(file); ; directory = NodePath.dirname(directory)) {
    const project = readProject(directory);
    if (project) return project.catalogPattern.test(file) ? project : null;
    if (directory === REPO_ROOT || directory === NodePath.dirname(directory)) return null;
  }
}

// Translations bend the names in ways English does not: compounds (T3-Code-Server, t3-Befehl),
// suffixes (T3 Codes), T3 after its noun (hilo de T3) or right before CJK and Hangul text (T3는).
// These rules run on translations only: the source catalog keeps exactly the source-code rules,
// or its rebranded hashes would stop matching what `msg()` hashes at runtime.
const WORD = String.raw`\p{sc=Latin}\p{sc=Cyrillic}\p{N}_`;
const TRANSLATED_NAME = new RegExp(
  String.raw`(?<![${WORD}!@./$\\-])T3(?:\s+|[-\u2011])(Code|Connect)(?=s?(?![${WORD}]))`,
  "gu",
);
// "T3 Chat" is another product and "T3 Tools" the company; T3CODE_HOME is an env var.
const TRANSLATED_BARE_NAME = new RegExp(
  String.raw`(?<![${WORD}!@./$\\-])T3(?![${WORD}]|\s*[-\u2011]?\s*Chat|\s+Tools)`,
  "gu",
);
// Not a path (~/.t3, t3/ refs), file (t3.json), id (t3:default), package (npx t3, t3@latest).
const TRANSLATED_CLI_COMMAND = new RegExp(
  String.raw`(?<![${WORD}@./~$:\\-])(?<!(?:npx|bunx|pnpx|dlx|-g)\s+)${UPSTREAM_CLI_COMMAND}(?![${WORD}/@:\\]|\.[\p{L}\p{N}_/\\]|-(?!\p{L}))`,
  "gu",
);

function rewriteTranslatedText(text: string, options: BrandRewriteOptions): string {
  const branded = rewriteBrandText(text, options)
    .replace(TRANSLATED_NAME, (_match, word: string) =>
      word === "Code" ? PRODUCT_NAME : CONNECT_PRODUCT_NAME,
    )
    .replace(TRANSLATED_BARE_NAME, PRODUCT_NAME);
  // A message that is only "t3" names the executable, as in source (see cliCommandText.ts).
  if (options.cliCommand !== true || branded === UPSTREAM_CLI_COMMAND) return branded;
  return branded.replace(TRANSLATED_CLI_COMMAND, CLI_COMMAND);
}

function rewriteTree(
  value: unknown,
  options: BrandRewriteOptions,
  rewriteText: (text: string, options: BrandRewriteOptions) => string = rewriteBrandText,
): unknown {
  if (typeof value === "string") return rewriteText(value, options);
  if (Array.isArray(value)) return value.map((item) => rewriteTree(item, options, rewriteText));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, rewriteTree(item, options, rewriteText)]),
    );
  }
  return value;
}

const aliasCache = new Map<string, { readonly mtimeMs: number; readonly aliases: Aliases }>();
type Aliases = ReadonlyMap<string, string>;

/** Upstream key -> rebranded key, for source messages whose key is their plain runtime hash. */
function aliasesFor(sourceCatalogPath: string, options: BrandRewriteOptions): Aliases {
  const { mtimeMs } = NodeFS.statSync(sourceCatalogPath);
  const cacheKey = `${sourceCatalogPath}\0${options.cliCommand === true}`;
  const cached = aliasCache.get(cacheKey);
  if (cached?.mtimeMs === mtimeMs) return cached.aliases;
  const hash = hashSource();
  const aliases = new Map<string, string>();
  const source = JSON.parse(NodeFS.readFileSync(sourceCatalogPath, "utf8")) as Record<
    string,
    unknown
  >;
  for (const [key, tree] of Object.entries(source)) {
    if (!hasBrandText(JSON.stringify(tree), options)) continue;
    // A message with a context or length limit hashes with them; the catalog does not record them.
    if (hash({ source: tree, dataFormat: "MESSAGE_TREE" }) !== key) continue;
    aliases.set(key, hash({ source: rewriteTree(tree, options), dataFormat: "MESSAGE_TREE" }));
  }
  aliasCache.set(cacheKey, { mtimeMs, aliases });
  return aliases;
}

/**
 * Rebrands a GT translation catalog (raw JSON) and adds rebranded-hash aliases. Returns null when
 * `file` is not a catalog of a GT project in this repo.
 */
export function rewriteBrandInCatalog(
  file: string,
  json: string,
  options: BrandRewriteOptions = {},
): string | null {
  const normalized = NodePath.normalize(file);
  const project = projectForCatalog(normalized);
  if (!project) return null;
  const translated = project.catalogPattern.exec(normalized)?.[1] !== project.defaultLocale;
  const rewriteText = translated ? rewriteTranslatedText : rewriteBrandText;
  const catalog = JSON.parse(json) as Record<string, unknown>;
  const aliases = aliasesFor(project.sourceCatalogPath, options);
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(catalog)) {
    output[key] = rewriteTree(value, options, rewriteText);
  }
  for (const key of Object.keys(catalog)) {
    const alias = aliases.get(key);
    if (alias !== undefined && !(alias in output)) output[alias] = output[key];
  }
  return JSON.stringify(output);
}

/** Rebrands a raw JSON module: catalogs with their aliases, anything else as plain text. */
export function rewriteBrandInJson(
  file: string,
  json: string,
  options: BrandRewriteOptions = {},
): string {
  // A catalog needs its aliases even when no translation in it names the product.
  return (
    rewriteBrandInCatalog(file, json, options) ??
    (hasBrandText(json, options) ? rewriteBrandText(json, options) : json)
  );
}
