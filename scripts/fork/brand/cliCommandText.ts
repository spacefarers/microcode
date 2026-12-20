// oxlint-disable effecttsgo/node-builtin-import -- Bundler hooks run before any Effect runtime exists.
// microcode: rewrites upstream's CLI command name (`t3`) in display text, so help and error text in
// every bundle names CLI_COMMAND. On a host that also runs T3 Code, `t3 up` would
// act on T3 Code. Paths (`~/.t3`, `versions/<v>/t3`), package names (`@t3tools`, `npx t3`,
// `t3@latest`; a version such as `t3@1.2.3` is the CLI release), URLs, env vars and a literal that is only "t3" (the executable inside a version
// folder) are left as written.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { parseSync } from "vite-plus";

import { CLI_COMMAND } from "../../../packages/shared/src/productIdentity.ts";

/** The upstream command name this rule replaces. */
export const UPSTREAM_CLI_COMMAND = "t3";
/** The CLI's command tree; its subcommand names decide what reads as a command line. */
const CLI_DEFINITION = NodePath.resolve(import.meta.dirname, "../../../apps/server/src/binCli.ts");

interface AstNode {
  readonly type: string;
  readonly [key: string]: unknown;
}

const isNode = (value: unknown): value is AstNode =>
  typeof value === "object" && value !== null && typeof (value as AstNode).type === "string";

const stringValue = (node: unknown): string | undefined =>
  isNode(node) && node.type === "Literal" && typeof node.value === "string"
    ? node.value
    : undefined;

/**
 * Public subcommand names in binCli.ts: each lazy entry's `name: "..."` and each
 * `Command.make("...")`. Hidden `__` commands are skipped; nobody is told to type them.
 */
export function readCliSubcommands(file: string = CLI_DEFINITION): ReadonlyArray<string> {
  const code = NodeFS.readFileSync(file, "utf8");
  const parsed = parseSync(file, code, { lang: "ts", sourceType: "module" });
  if (parsed.errors.length > 0) throw new Error(`microcode: could not parse ${file}`);
  const names = new Set<string>();
  const visit = (node: AstNode) => {
    if (node.type === "Property") {
      const key = node.key as AstNode;
      const name =
        key.type === "Identifier" && key.name === "name" ? stringValue(node.value) : undefined;
      if (name !== undefined) names.add(name);
    } else if (node.type === "CallExpression") {
      const callee = node.callee as AstNode;
      const object = callee.object as AstNode | undefined;
      const property = callee.property as AstNode | undefined;
      if (
        callee.type === "MemberExpression" &&
        object?.type === "Identifier" &&
        object.name === "Command" &&
        property?.type === "Identifier" &&
        property.name === "make"
      ) {
        const name = stringValue((node.arguments as unknown[])[0]);
        if (name !== undefined) names.add(name);
      }
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const item of child) if (isNode(item)) visit(item);
      } else if (isNode(child)) {
        visit(child);
      }
    }
  };
  visit(parsed.program as unknown as AstNode);
  const subcommands = [...names].filter((name) => /^[a-z][a-z0-9-]*$/.test(name)).toSorted();
  // Fail the build rather than silently stop rewriting when upstream moves the command tree.
  if (subcommands.length === 0) throw new Error(`microcode: no CLI subcommands found in ${file}`);
  return subcommands;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

let commandArgumentCache: RegExp | undefined;
/** What follows the command name in a command line: a subcommand, a flag or a path. */
function commandArgument(): RegExp {
  if (commandArgumentCache) return commandArgumentCache;
  const subcommands = readCliSubcommands().map(escapeRegExp).join("|");
  commandArgumentCache = new RegExp(
    `[ \\t]+(?:(?:${subcommands})(?![\\w-])|--?[a-z]|\\.{1,2}[\\\\/])`,
    "y",
  );
  return commandArgumentCache;
}

const upstreamCommandPattern = new RegExp(escapeRegExp(UPSTREAM_CLI_COMMAND), "g");

// Context checks read a short window before the name, so long modules stay linear.
const LOOKBEHIND_WINDOW = 16;
// A package spec or runner (`npx t3 browser setup`, `npm uninstall -g t3`) names the npm package.
const PACKAGE_CONTEXT = /(?:(?:^|[\s(`"'])(?:npx|bunx|pnpx|dlx)|\s-g)[ \t]+$/;
// A source escape such as `\n` or `\t` right before the name.
const ESCAPE_BEFORE = /\\[nrt]$/;
const BACKTICK_AFTER = /\\?`/y;
// What may follow the name in a sentence: a space, punctuation, a closing quote, or the end.
const PROSE_AFTER = /(?:[ \t]|[,:;!?)]|\.(?![\w/\\])|\\[nrt"'`]|["'`]|$)/y;
// A release of the command: `t3@1.2.3`, or `t3@${version}` (a template piece ends at the `@`; a
// whole module, which a bundler checks before parsing, still has the `${`).
const VERSION_AFTER = /@(?:\d|$|\$\{)/y;

const matchesAt = (pattern: RegExp, text: string, index: number) => {
  pattern.lastIndex = index;
  return pattern.test(text);
};

/** Whether the `t3` at `offset` is the CLI command; see the module comment for what is not. */
function isCliCommandName(text: string, offset: number): boolean {
  const before = text.slice(Math.max(0, offset - LOOKBEHIND_WINDOW), offset);
  const end = offset + UPSTREAM_CLI_COMMAND.length;
  const previous = before.at(-1);
  let left: "edge" | "space" | "quote";
  if (previous === undefined || ESCAPE_BEFORE.test(before)) left = "edge";
  else if (/\s/.test(previous) || previous === "(") left = "space";
  else if (previous === '"' || previous === "'" || previous === "`") left = "quote";
  else return false;
  if (PACKAGE_CONTEXT.test(before)) return false;
  if (matchesAt(VERSION_AFTER, text, end)) return true;
  // A command line: `t3 pair`, "t3 --help", t3 ./my-project.
  if (matchesAt(commandArgument(), text, end)) return true;
  // The bare command in code formatting: `t3`, or \`t3\` inside a template literal.
  if (previous === "`" && matchesAt(BACKTICK_AFTER, text, end)) return true;
  // The command in a sentence: "Remove t3 from this machine", "Could not install t3: ...".
  return left === "space" && matchesAt(PROSE_AFTER, text, end);
}

export function hasCliCommandText(text: string): boolean {
  return rewriteCliCommandText(text) !== text;
}

/** Renames upstream's CLI command to CLI_COMMAND where the text tells a person to run it. */
export function rewriteCliCommandText(text: string): string {
  if (!text.includes(UPSTREAM_CLI_COMMAND)) return text;
  return text.replace(upstreamCommandPattern, (match, offset: number) =>
    isCliCommandName(text, offset) ? CLI_COMMAND : match,
  );
}
