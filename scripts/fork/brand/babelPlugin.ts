// microcode: the mobile (Metro/Babel) half of the build-time rebrand. See vitePlugin.ts.
import { hasBrandText, isTestRun, rewriteBrandText, shouldRewriteModule } from "./brandText.ts";

// Structural Babel types: scripts/ does not depend on @babel/core.
interface Extra {
  raw?: string;
  rawValue?: unknown;
  [key: string]: unknown;
}
interface TextNode {
  type: string;
  value: string | { raw: string; cooked?: string | null | undefined };
  extra?: Extra;
}
interface NodePath {
  node: TextNode;
  parentPath: { node: { type: string; callee?: { type: string; name?: string } } } | null;
  listKey?: string;
  key?: string | number | null;
  traverse(visitor: Record<string, (path: NodePath) => void>): void;
}
interface PluginPass {
  filename?: string | null;
}
interface BabelConfig {
  plugins?: unknown[];
  [key: string]: unknown;
}

/** Specifiers name modules, not things a person reads. */
function isModuleSpecifier(path: NodePath): boolean {
  const parent = path.parentPath?.node;
  if (!parent) return false;
  if (path.key === "source") return true;
  if (parent.type !== "CallExpression" || path.listKey !== "arguments" || path.key !== 0) {
    return false;
  }
  const callee = parent.callee;
  return callee?.type === "Import" || (callee?.type === "Identifier" && callee.name === "require");
}

/** Rewrites a literal only when its source text names upstream, so `T3\u0020Code` opts out. */
function rewriteLiteral(path: NodePath) {
  const { node } = path;
  if (typeof node.value !== "string" || isModuleSpecifier(path)) return;
  const raw = node.extra?.raw ?? node.value;
  if (!hasBrandText(raw)) return;
  node.value = rewriteBrandText(node.value);
  if (node.extra?.raw !== undefined) {
    node.extra = { ...node.extra, raw: rewriteBrandText(node.extra.raw), rawValue: node.value };
  }
}

function rewriteTemplateElement(path: NodePath) {
  const { value } = path.node;
  if (typeof value === "string" || !hasBrandText(value.raw)) return;
  path.node.value = {
    raw: rewriteBrandText(value.raw),
    cooked: value.cooked == null ? value.cooked : rewriteBrandText(value.cooked),
  };
}

const visitor = {
  StringLiteral: rewriteLiteral,
  JSXText: rewriteLiteral,
  TemplateElement: rewriteTemplateElement,
};

/**
 * Rewrites on Program exit: GT's `precomputeMessages` has hashed every message from upstream's
 * English on Program enter, so translated catalogs (rewritten by metroTransformer.ts) still match.
 */
export function microcodeBrandBabelPlugin() {
  return {
    name: "microcode:brand-rewrite",
    visitor: {
      Program: {
        exit(path: NodePath, state: PluginPass) {
          if (!shouldRewriteModule(state.filename)) return;
          path.traverse(visitor);
        },
      },
    },
  };
}

/** Appends the rebrand to a Babel config function (babel.config.js's export). */
export function withMicrocodeBrandBabel<Api>(
  createConfig: (api: Api) => BabelConfig,
): (api: Api) => BabelConfig {
  return (api) => {
    const config = createConfig(api);
    if (isTestRun()) return config;
    return { ...config, plugins: [...(config.plugins ?? []), microcodeBrandBabelPlugin] };
  };
}
