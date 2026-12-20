#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot build check with no Effect runtime; runs directly under Node.
// microcode: fails when build output still names an upstream phone-home endpoint.
//   node scripts/fork/check-no-phone-home.ts [--include-maps] [--all] [dir ...]
// No dirs: scans the default build outputs that exist. Exit 0 clean, 1 hits, 2 nothing scanned.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import {
  BUILD_CHECK_ALLOWLIST,
  EGRESS_DENYLIST,
  type EgressRule,
} from "../../apps/server/src/fork/phoneHomeDenylist.ts";

const REPO_ROOT = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "../..",
);

/** A trailing `*` matches sibling directories by prefix, such as dist and dist-electron. */
const DEFAULT_TARGETS = [
  "apps/server/dist",
  "apps/server/dist-exe",
  "apps/web/dist",
  "apps/desktop/dist*",
  "apps/mobile/dist",
  "apps/mobile/ios/build",
  "apps/mobile/android/app/build/generated/assets",
];

const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git"]);
const SKIPPED_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".ico",
  ".icns",
  ".svgz",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".mp3",
  ".mp4",
  ".wav",
  ".ogg",
  ".webm",
]);
const CONTEXT_CHARS = 200;
const SAMPLE_CHARS = 140;
const MAX_SAMPLES_PER_FILE = 5;

interface Hit {
  readonly file: string;
  readonly rule: EgressRule;
  readonly match: string;
  readonly sample: string;
  readonly allowedBecause: string | undefined;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function rulePattern(rule: EgressRule): RegExp {
  // The lookbehind keeps `t3.codes` from matching inside another name such as `at3.codes`.
  const host =
    rule.subdomains === true
      ? `(?<![a-z0-9-])(?:[a-z0-9-]+\\.)*${escapeRegExp(rule.host)}`
      : `(?<![a-z0-9.-])${escapeRegExp(rule.host)}`;
  const tail =
    rule.pathPrefix === undefined
      ? "(?![a-z0-9-])"
      : `${escapeRegExp(rule.pathPrefix)}(?![a-z0-9_.-])`;
  return new RegExp(`${host}${tail}`, "gi");
}

function allowedBecause(text: string, index: number, length: number): string | undefined {
  const start = Math.max(0, index - CONTEXT_CHARS);
  const context = text.slice(start, index + length + CONTEXT_CHARS);
  const hitStart = index - start;
  const hitEnd = hitStart + length;
  for (const { reason, pattern } of BUILD_CHECK_ALLOWLIST) {
    const global = new RegExp(
      pattern.source,
      pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`,
    );
    for (const match of context.matchAll(global)) {
      if (match.index <= hitStart && match.index + match[0].length >= hitEnd) return reason;
    }
  }
  return undefined;
}

function printable(text: string): string {
  return text.replace(/[^\x20-\x7e]+/g, " ").trim();
}

function scanText(
  file: string,
  text: string,
  patterns: ReadonlyArray<[EgressRule, RegExp]>,
): Hit[] {
  const hits: Hit[] = [];
  for (const [rule, pattern] of patterns) {
    for (const match of text.matchAll(pattern)) {
      const half = Math.floor((SAMPLE_CHARS - match[0].length) / 2);
      hits.push({
        file,
        rule,
        match: match[0],
        sample: printable(
          text.slice(Math.max(0, match.index - half), match.index + match[0].length + half),
        ),
        allowedBecause: allowedBecause(text, match.index, match[0].length),
      });
    }
  }
  return hits;
}

function* walk(path: string, includeMaps: boolean): Generator<string> {
  const stat = NodeFS.statSync(path);
  if (stat.isFile()) {
    yield path;
    return;
  }
  for (const entry of NodeFS.readdirSync(path, { withFileTypes: true })) {
    const child = NodePath.join(path, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) yield* walk(child, includeMaps);
      continue;
    }
    if (!entry.isFile()) continue;
    const extension = NodePath.extname(entry.name).toLowerCase();
    if (SKIPPED_EXTENSIONS.has(extension)) continue;
    if (extension === ".map" && !includeMaps) continue;
    yield child;
  }
}

function expandTarget(target: string): string[] {
  const absolute = NodePath.resolve(REPO_ROOT, target);
  if (!absolute.endsWith("*")) return NodeFS.existsSync(absolute) ? [absolute] : [];
  const parent = NodePath.dirname(absolute);
  const prefix = NodePath.basename(absolute).slice(0, -1);
  if (!NodeFS.existsSync(parent)) return [];
  return NodeFS.readdirSync(parent, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
    .map((entry) => NodePath.join(parent, entry.name));
}

function main(argv: ReadonlyArray<string>): number {
  const includeMaps = argv.includes("--include-maps");
  const showAllowed = argv.includes("--all");
  const explicit = argv.filter((arg) => !arg.startsWith("--"));
  const missing = explicit.filter((target) => !NodeFS.existsSync(NodePath.resolve(target)));
  if (missing.length > 0) {
    console.error(`Not found: ${missing.join(", ")}`);
    return 2;
  }
  const roots =
    explicit.length > 0
      ? explicit.map((target) => NodePath.resolve(target))
      : DEFAULT_TARGETS.flatMap(expandTarget);
  if (roots.length === 0) {
    console.error(
      `No build output found. Build first or pass dirs; defaults: ${DEFAULT_TARGETS.join(", ")}`,
    );
    return 2;
  }

  const patterns = EGRESS_DENYLIST.filter((rule) => rule.checkBuilds !== false).map(
    (rule) => [rule, rulePattern(rule)] as [EgressRule, RegExp],
  );
  let files = 0;
  const hits: Hit[] = [];
  for (const root of roots) {
    for (const file of walk(root, includeMaps)) {
      files += 1;
      // latin1 keeps every byte, so text inside binary containers (asar, Hermes bytecode) matches too.
      hits.push(
        ...scanText(
          NodePath.relative(REPO_ROOT, file),
          NodeFS.readFileSync(file, "latin1"),
          patterns,
        ),
      );
    }
  }

  const blocking = hits.filter((hit) => hit.allowedBecause === undefined);
  const allowed = hits.length - blocking.length;
  console.log(
    `Scanned ${files} files in ${roots.map((root) => NodePath.relative(REPO_ROOT, root) || ".").join(", ")}.`,
  );
  const shown = showAllowed ? hits : blocking;
  const byFile = Map.groupBy(shown, (hit) => hit.file);
  for (const [file, fileHits] of byFile) {
    console.log(`\n${file}: ${fileHits.length} hit(s)`);
    for (const hit of fileHits.slice(0, MAX_SAMPLES_PER_FILE)) {
      const note = hit.allowedBecause === undefined ? "" : ` [allowed: ${hit.allowedBecause}]`;
      console.log(`  ${hit.rule.id} ${hit.match}${note}\n    ...${hit.sample}...`);
    }
    if (fileHits.length > MAX_SAMPLES_PER_FILE) {
      console.log(`  ... ${fileHits.length - MAX_SAMPLES_PER_FILE} more`);
    }
  }
  if (blocking.length === 0) {
    console.log(`\nNo phone-home endpoints found (${allowed} allowlisted link(s)).`);
    return 0;
  }
  console.log(
    `\n${blocking.length} phone-home reference(s) found (${allowed} allowlisted link(s)).`,
  );
  return 1;
}

process.exitCode = main(process.argv.slice(2));
