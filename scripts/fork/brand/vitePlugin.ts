// microcode: bundler plugins that rebrand upstream's display strings at build time, so the fork
// never edits the ~1,200 source lines and ~5,000 translation lines that name "T3 Code".
import type { Plugin } from "vite-plus";
import type { Rolldown } from "vite-plus/pack";

import { isTestRun, rewriteBrandText, shouldRewriteModule } from "./brandText.ts";
import { rewriteBrandInModule } from "./rewriteModule.ts";

const NAME = "microcode:brand-rewrite";

function transform(code: string, id: string) {
  if (!shouldRewriteModule(id)) return null;
  const output = rewriteBrandInModule(code, id);
  // Edits stay inside literals on their own lines; `map: null` keeps the incoming source map.
  return output === null ? null : { code: output, map: null };
}

/**
 * Vite (web) plugins. Source is rewritten after every other plugin, so GT's compiler has already
 * hashed each tagged-template message from its upstream English. JSON (the translation catalogs)
 * is rewritten before Vite turns it into JavaScript, when catalog.ts can still read it as JSON.
 * index.html is rewritten too.
 */
export function microcodeBrandVitePlugin(): Plugin[] {
  const apply = () => !isTestRun();
  return [
    {
      name: `${NAME}:json`,
      enforce: "pre",
      apply,
      transform: { filter: { id: /\.json(?:$|\?)/ }, handler: transform },
    },
    {
      name: NAME,
      enforce: "post",
      apply,
      transform,
      transformIndexHtml: { order: "post", handler: (html) => rewriteBrandText(html) },
    },
  ];
}

/** Rolldown (`vp pack`: server, desktop) plugin; it reads TypeScript before it is compiled. */
export function microcodeBrandRolldownPlugin(): Rolldown.Plugin {
  return { name: NAME, transform: { order: "post", handler: transform } };
}

/** Adds the rebrand to every entry of a multi-entry `pack` config. */
export function withMicrocodeBrandRewrite<T extends { plugins?: Rolldown.RolldownPluginOption }>(
  configs: ReadonlyArray<T>,
): T[] {
  return configs.map((config) => ({
    ...config,
    plugins: [microcodeBrandRolldownPlugin(), config.plugins],
  }));
}
