// microcode: rewrites upstream's product names inside a module's string, template and JSX text
// literals. Code, identifiers, comments and module specifiers are left as written.
import { parseSync } from "vite-plus";

import {
  type BrandRewriteOptions,
  hasBrandText,
  isPackageSpecPiece,
  rewriteBrandText,
} from "./brandText.ts";
import { rewriteBrandInJson } from "./catalog.ts";

interface AstNode {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
}

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

type Lang = "js" | "jsx" | "ts" | "tsx";

function langFor(file: string): Lang {
  if (/\.[cm]?tsx$/.test(file)) return "tsx";
  if (/\.[cm]?ts$/.test(file)) return "ts";
  return "jsx";
}

function isNode(value: unknown): value is AstNode {
  return typeof value === "object" && value !== null && typeof (value as AstNode).type === "string";
}

/** Specifiers name modules, not things a person reads. */
function isModuleSpecifier(node: AstNode, parent: AstNode | null, key: string): boolean {
  if (!parent) return false;
  if (key === "source") return true;
  if (parent.type === "TSExternalModuleReference" || parent.type === "TSImportType") return true;
  if (parent.type !== "CallExpression" || key !== "arguments") return false;
  const callee = parent.callee as AstNode | undefined;
  return (
    callee?.type === "Identifier" &&
    callee.name === "require" &&
    (parent.arguments as unknown[])[0] === node
  );
}

function nextQuasiRaw(node: AstNode, parent: AstNode | null): string | undefined {
  const quasis = parent?.quasis as AstNode[] | undefined;
  const next = quasis?.[quasis.indexOf(node) + 1]?.value as { raw: string } | undefined;
  return next?.raw;
}

function collectEdits(code: string, root: AstNode, options: BrandRewriteOptions): Edit[] {
  const edits: Edit[] = [];
  const visit = (node: AstNode, parent: AstNode | null, key: string) => {
    const isText =
      (node.type === "Literal" && typeof node.value === "string") ||
      node.type === "TemplateElement" ||
      node.type === "JSXText";
    if (isText && !isModuleSpecifier(node, parent, key)) {
      let { start, end } = node;
      if (node.type === "TemplateElement") {
        // The span includes the delimiters (`` ` ``, `}`, `${`); rules read the piece's own text.
        if (code[start] === "`" || code[start] === "}") start += 1;
        end -= code.endsWith("${", end) ? 2 : code[end - 1] === "`" ? 1 : 0;
        if (isPackageSpecPiece(code.slice(start, end), nextQuasiRaw(node, parent))) return;
      }
      const raw = code.slice(start, end);
      const text = rewriteBrandText(raw, options);
      if (text !== raw) edits.push({ start, end, text });
      return;
    }
    for (const [childKey, child] of Object.entries(node)) {
      if (Array.isArray(child)) {
        for (const item of child) if (isNode(item)) visit(item, node, childKey);
      } else if (isNode(child)) {
        visit(child, node, childKey);
      }
    }
  };
  visit(root, null, "");
  return edits;
}

/**
 * Returns the module with upstream's product names rebranded, or null when nothing changes.
 * `id` picks the parser (TS, TSX or JS with JSX); JSON modules are display data throughout.
 */
export function rewriteBrandInModule(
  code: string,
  id: string,
  options: BrandRewriteOptions = {},
): string | null {
  const file = id.split("?", 1)[0]!;
  if (file.endsWith(".json") && /^\s*[[{]/.test(code)) {
    const output = rewriteBrandInJson(file, code, options);
    return output === code ? null : output;
  }
  if (!hasBrandText(code, options)) return null;
  // A late bundler hook hands over a .tsx module already compiled to JS; fall back to JS then.
  let parsed = parseSync(file, code, { lang: langFor(file), sourceType: "module" });
  if (parsed.errors.length > 0) {
    parsed = parseSync(file, code, { lang: "jsx", sourceType: "module" });
  }
  if (parsed.errors.length > 0) return null;
  const edits = collectEdits(code, parsed.program as unknown as AstNode, options);
  if (edits.length === 0) return null;
  let output = code;
  for (const edit of edits.toSorted((a, b) => b.start - a.start)) {
    output = output.slice(0, edit.start) + edit.text + output.slice(edit.end);
  }
  return output;
}
