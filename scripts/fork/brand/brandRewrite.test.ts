// oxlint-disable effecttsgo/node-builtin-import -- Plain Node fixtures for the bundler-side rebrand.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  CLI_COMMAND,
  CONNECT_PRODUCT_NAME,
  PRODUCT_NAME,
} from "../../../packages/shared/src/productIdentity.ts";
import { microcodeBrandBabelPlugin } from "./babelPlugin.ts";
import { REPO_ROOT, rewriteBrandText, shouldRewriteModule } from "./brandText.ts";
import { transform, withMicrocodeBrandTransformer } from "./metroTransformer.ts";
import { rewriteBrandInModule } from "./rewriteModule.ts";

const inRepo = (relative: string) => NodePath.join(REPO_ROOT, relative);

// GT's runtime catalog key for a plain message, resolved the way catalog.ts resolves it.
const gtHash = (source: string) => {
  const gtRequire = NodeModule.createRequire(
    NodeModule.createRequire(inRepo("packages/shared/package.json")).resolve("gt-i18n"),
  );
  const { hashSource } = gtRequire("generaltranslation/id") as {
    hashSource(input: { source: unknown; dataFormat: string }): string;
  };
  return hashSource({ source, dataFormat: "MESSAGE_TREE" });
};

describe("rewriteBrandText", () => {
  it("renames both upstream products", () => {
    expect(rewriteBrandText("Open T3 Code")).toBe(`Open ${PRODUCT_NAME}`);
    expect(rewriteBrandText("Sign in to T3 Connect.")).toBe(`Sign in to ${CONNECT_PRODUCT_NAME}.`);
    expect(rewriteBrandText("T3 Code's T3 Connect")).toBe(
      `${PRODUCT_NAME}'s ${CONNECT_PRODUCT_NAME}`,
    );
  });

  it("leaves identifiers, keys, env vars, domains and other words alone", () => {
    for (const text of [
      "T3CODE_HOME",
      "t3code:theme",
      "t3-code",
      "https://t3.codes/download",
      "T3 Codex",
      "AT3 Code",
      "T3 Coder",
      "T3",
      "T3Code",
    ]) {
      expect(rewriteBrandText(text)).toBe(text);
    }
  });

  it("renames a bare T3 that names the product, not other T3s", () => {
    expect(rewriteBrandText("Open pages in T3's browser.")).toBe(
      `Open pages in ${PRODUCT_NAME}'s browser.`,
    );
    expect(rewriteBrandText("Start T3 to finish. The T3 home is free.")).toBe(
      `Start ${PRODUCT_NAME} to finish. The ${PRODUCT_NAME} home is free.`,
    );
    for (const text of [
      "Link T3 Chat",
      "const { workflow } = T3;",
      "T3-Link-Expires-At",
      "[!T3-INSIGHT-1]",
      "Add-Type -Namespace T3 -PassThru",
    ]) {
      expect(rewriteBrandText(text)).toBe(text);
    }
  });

  it("matches next to non-Latin text", () => {
    expect(rewriteBrandText("T3 Code の更新")).toBe(`${PRODUCT_NAME} の更新`);
    expect(rewriteBrandText("(T3 Code)")).toBe(`(${PRODUCT_NAME})`);
  });

  it("keeps line breaks so JSX whitespace and line numbers still line up", () => {
    const connect = rewriteBrandText("available through T3\n        Connect.");
    expect(connect).toBe(`available through ${PRODUCT_NAME}\n        Connect.`);
    const code = rewriteBrandText("opens T3\n  Code.");
    expect(code).toBe(`opens \n  ${PRODUCT_NAME}.`);
    expect(code.split("\n")).toHaveLength(2);
  });

  it("treats a source escape such as \\n as a boundary", () => {
    // t3ToolSentences.ts keys its map by labels joined with "\n"; the labels themselves are rewritten.
    expect(rewriteBrandText(String.raw`"Create\nCreating\nCreated\nT3 threads"`)).toBe(
      String.raw`"Create\nCreating\nCreated\n${PRODUCT_NAME} threads"`,
    );
    expect(rewriteBrandText(String.raw`"Open\tT3 Code"`)).toBe(String.raw`"Open\t${PRODUCT_NAME}"`);
  });

  it("does not match an escaped name, the way to keep upstream's name on purpose", () => {
    expect(rewriteBrandText(String.raw`"T3\u0020Code"`)).toBe(String.raw`"T3\u0020Code"`);
  });
});

describe("rewriteBrandInModule", () => {
  it("rewrites string, template and JSX text literals in TSX", () => {
    const source = [
      `import { T } from "gt-react";`,
      `const title: string = "T3 Code";`,
      "const label = `Restart T3 Code ${version}?`;",
      `export const View = () => <p aria-label="T3 Code">Welcome to T3 Code<T>T3 Connect</T></p>;`,
    ].join("\n");
    const output = rewriteBrandInModule(source, inRepo("apps/web/src/View.tsx"));
    expect(output).toBe(
      [
        `import { T } from "gt-react";`,
        `const title: string = "${PRODUCT_NAME}";`,
        `const label = \`Restart ${PRODUCT_NAME} \${version}?\`;`,
        `export const View = () => <p aria-label="${PRODUCT_NAME}">Welcome to ${PRODUCT_NAME}<T>${CONNECT_PRODUCT_NAME}</T></p>;`,
      ].join("\n"),
    );
  });

  it("leaves comments, regular expressions, identifiers and module specifiers alone", () => {
    const source = [
      `// Mirrors how T3 Code names things.`,
      `import data from "./T3 Code.json";`,
      `export * from "./T3 Code/other";`,
      `const lazy = () => import("./T3 Code/lazy");`,
      `const legacy = require("./T3 Code/legacy");`,
      `const pattern = /T3 Code/;`,
      `const T3Code = { T3Code: process.env.T3CODE_HOME };`,
      `/* T3 Code */ export { data, lazy, legacy, pattern, T3Code };`,
    ].join("\n");
    expect(rewriteBrandInModule(source, inRepo("apps/server/src/a.ts"))).toBeNull();
  });

  it("keeps an escaped name", () => {
    const source = String.raw`export const upstream = "T3\u0020Code";`;
    expect(rewriteBrandInModule(source, inRepo("apps/web/src/a.ts"))).toBeNull();
  });

  it("rewrites a module a late bundler hook has already compiled from TSX", () => {
    const source = `import { jsx } from "react/jsx-runtime";\nexport const a = jsx("p", { children: "T3 Code" });`;
    expect(rewriteBrandInModule(source, inRepo("apps/web/src/a.tsx"))).toBe(
      `import { jsx } from "react/jsx-runtime";\nexport const a = jsx("p", { children: "${PRODUCT_NAME}" });`,
    );
  });

  it("rewrites translation catalogs as raw JSON and as JSON modules", () => {
    const catalog = `{\n  "1c0b60942485e277": [["organization"], " verwaltet die Updates von T3 Code."]\n}\n`;
    const id = inRepo("apps/web/src/i18n/translations/de.json");
    const rewritten = JSON.parse(rewriteBrandInModule(catalog, id)!) as Record<string, unknown>;
    expect(rewritten["1c0b60942485e277"]).toEqual([
      ["organization"],
      ` verwaltet die Updates von ${PRODUCT_NAME}.`,
    ]);
    const module = `export default JSON.parse(${JSON.stringify(catalog)});`;
    expect(rewriteBrandInModule(module, id)).toBe(module.replace("T3 Code", PRODUCT_NAME));
  });

  it("keys a catalog entry under the rebranded message's runtime hash too", () => {
    // en.json: "e8ff40bafb2c5f3f": "T3 Connect timed out. Try again." (written as `msg("...")`,
    // which GT hashes at runtime from the rebranded text).
    const german = "Zeitüberschreitung bei T3 Connect. Versuche es erneut.";
    const id = inRepo("apps/web/src/i18n/translations/de.json");
    const rewritten = JSON.parse(
      rewriteBrandInModule(JSON.stringify({ e8ff40bafb2c5f3f: german }), id)!,
    ) as Record<string, unknown>;
    const rebranded = german.replace("T3 Connect", CONNECT_PRODUCT_NAME);
    expect(rewritten).toEqual({
      e8ff40bafb2c5f3f: rebranded,
      [gtHash(`${CONNECT_PRODUCT_NAME} timed out. Try again.`)]: rebranded,
    });
  });

  it("adds the alias even when the translation does not name the product", () => {
    const id = inRepo("apps/web/src/i18n/translations/de.json");
    const output = rewriteBrandInModule(
      JSON.stringify({ e8ff40bafb2c5f3f: "Zeitüberschreitung." }),
      id,
    );
    expect(Object.keys(JSON.parse(output!) as object)).toEqual([
      "e8ff40bafb2c5f3f",
      gtHash(`${CONNECT_PRODUCT_NAME} timed out. Try again.`),
    ]);
  });

  it("rewrites the compounds and word orders translations use, but not the English catalog", () => {
    const rewrite = (locale: string, text: string) => {
      const id = inRepo(`apps/web/src/i18n/translations/${locale}.json`);
      const output = rewriteBrandInModule(JSON.stringify({ a: text }), id);
      return output === null ? text : (JSON.parse(output) as { a: string }).a;
    };
    const cases: ReadonlyArray<readonly [string, string, string]> = [
      ["de", "Aktualisiere den T3-Code-Server.", `Aktualisiere den ${PRODUCT_NAME}-Server.`],
      ["de", "Dein T3-Connect-Konto", `Dein ${CONNECT_PRODUCT_NAME}-Konto`],
      [
        "de",
        "Dieses T3-Home ist nicht verfügbar",
        `Dieses ${PRODUCT_NAME}-Home ist nicht verfügbar`,
      ],
      ["sv", "Kör T3 Codes CLI", `Kör ${PRODUCT_NAME}s CLI`],
      ["sv", "Skickar till en T3-tråd", `Skickar till en ${PRODUCT_NAME}-tråd`],
      ["es", "Creó hilos de T3", `Creó hilos de ${PRODUCT_NAME}`],
      ["fr", "Lecture d’un fil T3", `Lecture d’un fil ${PRODUCT_NAME}`],
      ["ru", "Сервер T3 этой среды", `Сервер ${PRODUCT_NAME} этой среды`],
      ["ja", "この T3 ホームは利用できません", `この ${PRODUCT_NAME} ホームは利用できません`],
      ["zh", "T3 会话", `${PRODUCT_NAME} 会话`],
      ["ko", "T3는 이 홈을 사용 중입니다(PID", `${PRODUCT_NAME}는 이 홈을 사용 중입니다(PID`],
      [
        "pl",
        "używa tego katalogu domowego T3 (PID",
        `używa tego katalogu domowego ${PRODUCT_NAME} (PID`,
      ],
    ];
    for (const [locale, text, expected] of cases) expect(rewrite(locale, text)).toBe(expected);
    for (const text of [
      "Verknüpfe dein T3-Chat-Konto",
      "Upgrade auf T3 Chat",
      "Die Haftung von T3 Tools ist beschränkt.",
      "Setze T3CODE_HOME",
      "T3CODE_HOME을 설정",
    ]) {
      expect(rewrite("de", text)).toBe(text);
    }
    expect(rewrite("en", "the T3-Code-Server and hilos de T3")).toBe(
      "the T3-Code-Server and hilos de T3",
    );
  });

  it("rewrites JSON that is not a catalog as plain text", () => {
    const id = inRepo("apps/web/src/data.json");
    expect(rewriteBrandInModule(`{"title":"T3 Code"}`, id)).toBe(`{"title":"${PRODUCT_NAME}"}`);
    expect(rewriteBrandInModule(`{"title":"Codex"}`, id)).toBeNull();
  });

  it("returns null when the module has nothing to rewrite", () => {
    expect(rewriteBrandInModule(`export const a = "Codex";`, inRepo("a.ts"))).toBeNull();
  });
});

describe("shouldRewriteModule", () => {
  it("reads first-party source only", () => {
    expect(shouldRewriteModule(inRepo("apps/web/src/main.tsx"))).toBe(true);
    expect(shouldRewriteModule(`${inRepo("apps/web/src/main.tsx")}?v=123`)).toBe(true);
    expect(shouldRewriteModule(inRepo("packages/shared/src/remote.ts"))).toBe(true);
    expect(shouldRewriteModule(inRepo("apps/web/src/i18n/translations/ja.json"))).toBe(true);
    expect(shouldRewriteModule(inRepo("node_modules/gt-react/dist/index.js"))).toBe(false);
    expect(shouldRewriteModule(inRepo(".repos/t3code/src/a.ts"))).toBe(false);
    expect(shouldRewriteModule(inRepo("apps/web/src/index.css"))).toBe(false);
    expect(shouldRewriteModule("\0virtual:module")).toBe(false);
    expect(shouldRewriteModule("/elsewhere/project/a.ts")).toBe(false);
    expect(shouldRewriteModule(undefined)).toBe(false);
  });

  it("never rewrites the identity module, which names upstream in its attribution", () => {
    expect(shouldRewriteModule(inRepo("packages/shared/src/productIdentity.ts"))).toBe(false);
  });
});

describe("microcodeBrandBabelPlugin", () => {
  // scripts/ does not depend on Babel; the mobile app does.
  const babel = NodeModule.createRequire(inRepo("apps/mobile/package.json"))("@babel/core") as {
    transformSync(code: string, options: object): { code: string } | null;
  };
  const run = (code: string, filename = inRepo("apps/mobile/src/a.tsx")) =>
    babel.transformSync(code, {
      filename,
      babelrc: false,
      configFile: false,
      parserOpts: { plugins: ["jsx", "typescript"] },
      plugins: [microcodeBrandBabelPlugin],
    })?.code;

  it("rewrites display literals and keeps specifiers and escapes", () => {
    const output = run(
      [
        `import a from "./T3 Code";`,
        `const b = require("./T3 Code");`,
        `const c = "Allow T3 Code to use the camera";`,
        "const d = `T3 Connect ${b}`;",
        String.raw`const e = "T3\u0020Code";`,
        `const f = <Text>Open T3 Code</Text>;`,
      ].join("\n"),
    );
    expect(output).toContain(`import a from "./T3 Code";`);
    expect(output).toContain(`require("./T3 Code")`);
    expect(output).toContain(`"Allow ${PRODUCT_NAME} to use the camera"`);
    expect(output).toContain(`\`${CONNECT_PRODUCT_NAME} \${b}\``);
    expect(output).toContain(String.raw`"T3\u0020Code"`);
    expect(output).toContain(`<Text>Open ${PRODUCT_NAME}</Text>`);
  });

  it("renames the CLI command, except in fork-authored modules and package specs", () => {
    const source = [
      "const a = `Run \\`t3 connect status\\`.`;",
      "const b = `The t3@${version} update failed.`;",
      "const c = `${runner} t3@${version}`;",
    ].join("\n");
    const output = run(source);
    expect(output).toContain(`Run \\\`${CLI_COMMAND} connect status\\\`.`);
    expect(output).toContain(`The ${CLI_COMMAND}@\${version} update failed.`);
    expect(output).toContain("`${runner} t3@${version}`");
    expect(run(source, inRepo("apps/mobile/src/fork/a.ts"))).toContain("\\`t3 connect status\\`");
  });

  it("skips dependencies", () => {
    const output = run(`const c = "T3 Code";`, inRepo("node_modules/x/index.js"));
    expect(output).toContain(`"T3 Code"`);
  });
});

describe("metro transformer", () => {
  it("rewrites JSON catalogs before the wrapped transformer sees them", async () => {
    const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "microcode-metro-"));
    const upstreamPath = NodePath.join(directory, "upstream.cjs");
    NodeFS.writeFileSync(
      upstreamPath,
      "exports.transform = async (_c, _r, filename, data) => ({ filename, code: data.toString() });",
    );
    try {
      const config = withMicrocodeBrandTransformer({
        transformerPath: upstreamPath,
        transformer: {},
      });
      const projectRoot = inRepo("apps/mobile");
      const catalog = Buffer.from(`{"a":"T3 Code の更新","b":"\`t3 connect status\` を実行"}`);
      await expect(
        transform(config.transformer, projectRoot, "src/i18n/translations/ja.json", catalog, {}),
      ).resolves.toEqual({
        filename: "src/i18n/translations/ja.json",
        code: `{"a":"${PRODUCT_NAME} の更新","b":"\`${CLI_COMMAND} connect status\` を実行"}`,
      });
      const script = Buffer.from(`export const a = "T3 Code";`);
      await expect(
        transform(config.transformer, projectRoot, "src/a.ts", script, {}),
      ).resolves.toEqual({ filename: "src/a.ts", code: `export const a = "T3 Code";` });
    } finally {
      NodeFS.rmSync(directory, { recursive: true, force: true });
    }
  });
});
