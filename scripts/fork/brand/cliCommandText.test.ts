// oxlint-disable effecttsgo/node-builtin-import -- Plain Node fixtures for the bundler-side rebrand.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { CLI_COMMAND, PRODUCT_NAME } from "../../../packages/shared/src/productIdentity.ts";
import { REPO_ROOT, rewriteBrandText } from "./brandText.ts";
import { readCliSubcommands, rewriteCliCommandText } from "./cliCommandText.ts";
import { rewriteBrandInModule } from "./rewriteModule.ts";
import { microcodeBrandRolldownPlugin } from "./vitePlugin.ts";

const inRepo = (relative: string) => NodePath.join(REPO_ROOT, relative);
const cli = (text: string) => text.replaceAll("t3", CLI_COMMAND);

describe("readCliSubcommands", () => {
  it("reads the public subcommands from binCli.ts", () => {
    const subcommands = readCliSubcommands();
    for (const name of ["pair", "up", "service", "update", "connect", "status", "help"]) {
      expect(subcommands).toContain(name);
    }
    expect(subcommands.some((name) => name.startsWith("_"))).toBe(false);
  });

  it("collects lazy entry names and Command.make names, and fails on an empty tree", () => {
    const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "microcode-cli-"));
    try {
      const file = NodePath.join(directory, "binCli.ts");
      NodeFS.writeFileSync(
        file,
        [
          `const help = Command.make("help");`,
          `const root = Command.make(CLI_COMMAND, {});`,
          `const hidden = Command.make("__worker");`,
          `const entries = [{ name: "frobnicate", load: () => x }, { name: "__private" }];`,
          `interface Entry { readonly name: string }`,
        ].join("\n"),
      );
      expect(readCliSubcommands(file)).toEqual(["frobnicate", "help"]);
      NodeFS.writeFileSync(file, `export const nothing = 1;`);
      expect(() => readCliSubcommands(file)).toThrow(/no CLI subcommands/);
    } finally {
      NodeFS.rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe("rewriteCliCommandText", () => {
  // Raw literal text from apps/server/src, quotes and escapes included, as the bundler hook sees it.
  it("renames command lines: a subcommand, a flag or a path after the name", () => {
    for (const raw of [
      // binCli.ts
      '"The background service runs this too, without printing them: pair with `t3 pair`. To set up access from your other devices, run `t3 up`."',
      '"Set up T3 Connect for this machine. Same as `t3 up --connect`."',
      // serverOwnership.ts (template literal: escaped backticks)
      String.raw`On that machine, try \`t3 update\` and let it restart (or run \`t3 service restart\` if the update is already installed).`,
      // serverCommand.ts
      String.raw`. Use "t3 --help" for commands or an explicit path such as "t3 ./my-project" for a new directory.`,
      // connect.ts
      String.raw`"✕ Could not check T3 Connect\n  The T3 server on this machine did not answer.\n  Fix: run ` +
        '`t3 service status`, then `t3 connect status`."',
      // up.ts help examples, servicePreflight.ts, pair.ts label
      '"t3 status --json"',
      "t3 update --yes --base-dir ",
      '"t3 pair"',
    ]) {
      expect(rewriteCliCommandText(raw)).toBe(cli(raw));
    }
  });

  it("renames the bare command in code formatting", () => {
    // serverCommand.ts, Sqlite.ts, mcp/toolkits/feedback/tools.ts
    for (const raw of [
      '"Same as `t3`."',
      String.raw`Use the \`t3\` that matches the running server, or stop that server, then retry.`,
      '"Covers a T3 tool or `t3` command that misbehaved"',
    ]) {
      expect(rewriteCliCommandText(raw)).toBe(cli(raw));
    }
  });

  it("renames the command in a sentence", () => {
    // uninstall.ts, update.ts, install.ts, usage.ts, DatabaseMaintenance.ts, DesktopCliCommand.ts
    for (const raw of [
      '"Remove t3 from this machine: the background service, the launcher, and every downloaded version."',
      '" Run t3 to get started.\\n"',
      "Could not install t3: ",
      '"Usage requires a running T3 Code server. Start t3 or select its --base-dir."',
      '"Close other T3 Code apps and t3 commands on this machine, then try again."',
      '"left the t3 command to Settings beside another t3"',
      // up.ts, serviceLauncher.ts: a CLI release, as a template piece and as text.
      "installed · t3@",
      "Selected t3@0.1.17 runtime is missing or incomplete.",
    ]) {
      expect(rewriteCliCommandText(raw)).toBe(cli(raw));
    }
  });

  it("leaves paths, packages, URLs, env vars, ids and the version-folder executable alone", () => {
    for (const raw of [
      // The executable inside a version folder (pinnedRuntime.ts, bin.ts).
      '"t3"',
      "t3",
      '"runtime/versions/1.2.3/t3"',
      '"$dir/t3"',
      "first_t3",
      String.raw`\t3`,
      // Paths and files.
      '"~/.t3/userdata/statev2.sqlite"',
      '"Defaults to the current worktree\'s .t3."',
      '"t3.json"',
      // Packages and package runners.
      '"@t3tools/shared/productIdentity"',
      "use `npx t3@latest` if needed",
      '"sudo npx t3 browser setup"',
      "Remove it the same way (`npm uninstall -g t3`, or delete the checkout).",
      // URLs, env vars, ids, keys.
      '"https://t3.codes/install.sh"',
      "T3CODE_HOME",
      '"urn:t3:params:oauth:token-type:environment-bootstrap"',
      '"t3:default"',
      '"t3code"',
      "profile t3-chrome-headless-shell",
      // Data that is not a command line: git checkpoint messages, a --version line, a label.
      "t3 checkpoint ref=",
      '"t3 v$T3_ARCHIVE_VERSION"',
      '"t3 cli"',
      // Not a subcommand, and the product name is the other rule's.
      '"t3 updater"',
      '"Open T3 Code"',
    ]) {
      expect(rewriteCliCommandText(raw)).toBe(raw);
    }
  });
});

describe("cliCommand option", () => {
  const source = [
    `const t3 = "t3";`,
    `const path = "~/.t3";`,
    "export const hint = `Run \\`t3 up\\` to open T3 Code.`;",
    `export const label = "Remove t3 from this machine";`,
  ].join("\n");

  it("is off by default, so web and mobile bundles keep upstream's command name", () => {
    expect(rewriteBrandText("run `t3 up`")).toBe("run `t3 up`");
    expect(rewriteBrandInModule(source, inRepo("apps/server/src/x.ts"))).toBe(
      source.replace("T3 Code", PRODUCT_NAME),
    );
  });

  it("rewrites only text literals in a module, after the product names", () => {
    const output = rewriteBrandInModule(source, inRepo("apps/server/src/x.ts"), {
      cliCommand: true,
    });
    expect(output).toBe(
      [
        `const t3 = "t3";`,
        `const path = "~/.t3";`,
        `export const hint = \`Run \\\`${CLI_COMMAND} up\\\` to open ${PRODUCT_NAME}.\`;`,
        `export const label = "Remove ${CLI_COMMAND} from this machine";`,
      ].join("\n"),
    );
  });

  it("renames a release in template text but keeps package specs", () => {
    const at = (version: string) => `${CLI_COMMAND}@\${${version}}`;
    const source = [
      "const a = `installed · t3@${v}`;",
      "const b = `t3@${v} is a preview build.`;",
      "const c = `Refusing to replace t3@${a} with older t3@${b}.`;",
      // invocation.ts, npmRelease.ts, versionSkew.ts, pair.ts
      "const d = `t3@${channel}`;",
      'const e = ["view", `t3@${spec}`];',
      "const f = `${runner} t3@${targetVersion}`;",
      "const g = `npx t3@${version} pair${args}`;",
    ].join("\n");
    expect(rewriteBrandInModule(source, inRepo("apps/server/src/x.ts"), { cliCommand: true })).toBe(
      [
        `const a = \`installed · ${at("v")}\`;`,
        `const b = \`${at("v")} is a preview build.\`;`,
        `const c = \`Refusing to replace ${at("a")} with older ${at("b")}.\`;`,
        ...source.split("\n").slice(3),
      ].join("\n"),
    );
  });

  it("renames the command in translated catalogs where translations inflect it", () => {
    const rewrite = (locale: string, text: string) => {
      const id = inRepo(`apps/web/src/i18n/translations/${locale}.json`);
      const output = rewriteBrandInModule(JSON.stringify({ a: text }), id, { cliCommand: true });
      return output === null ? text : (JSON.parse(output) as { a: string }).a;
    };
    for (const [locale, text] of [
      ["de", "t3 konnte nicht installiert werden"],
      ["de", "Der t3-Befehl ist nicht verfügbar."],
      ["ko", "t3를 설치할 수 없습니다"],
      ["ja", "t3 コマンドの状態を読み込めません"],
      ["zh", "停止 t3，然后重启 t3。"],
    ] as const) {
      expect(rewrite(locale, text)).toBe(cli(text));
    }
    for (const text of [
      "t3",
      "Projekte und ihre t3.json",
      "Verwende `npx t3@latest`",
      "~/.t3/userdata",
      "ergibt t3/add-search",
      "npm uninstall -g t3",
      "t3.chat",
    ]) {
      expect(rewrite("de", text)).toBe(text);
    }
    expect(rewrite("en", "t3 could not start")).toBe("t3 could not start");
  });

  it("is on in the Rolldown plugin (server, desktop), except in fork-authored modules", () => {
    const plugin = microcodeBrandRolldownPlugin();
    const transform = plugin.transform as {
      handler(code: string, id: string): { code: string } | null;
    };
    const code = `export const hint = "run \`t3 pair\`";`;
    expect(transform.handler(code, inRepo("apps/server/src/cli/x.ts"))?.code).toBe(
      code.replace("t3", CLI_COMMAND),
    );
    // apps/server/src/fork/phoneHomeDenylist.ts: "upstream's `t3` npm release lookup".
    expect(transform.handler(code, inRepo("apps/server/src/fork/x.ts"))).toBeNull();
    const off = microcodeBrandRolldownPlugin({ cliCommand: false }).transform as typeof transform;
    expect(off.handler(code, inRepo("apps/server/src/cli/x.ts"))).toBeNull();
  });

  it("keys a catalog entry under the rewritten message's runtime hash", () => {
    const english = JSON.parse(
      NodeFS.readFileSync(inRepo("apps/web/src/i18n/translations/en.json"), "utf8"),
    ) as Record<string, string>;
    // A plain `msg("...")` that GT hashes at runtime.
    const key = "d7417ba9f3a49bf5";
    expect(english[key]).toContain("t3 pair");
    const id = inRepo("apps/web/src/i18n/translations/de.json");
    const german = "Oder mit t3 pair.";
    const output = JSON.parse(
      rewriteBrandInModule(JSON.stringify({ [key]: german }), id, { cliCommand: true })!,
    ) as Record<string, unknown>;
    const gtRequire = NodeModule.createRequire(
      NodeModule.createRequire(inRepo("packages/shared/package.json")).resolve("gt-i18n"),
    );
    const { hashSource } = gtRequire("generaltranslation/id") as {
      hashSource(input: { source: unknown; dataFormat: string }): string;
    };
    const rewritten = rewriteBrandText(english[key]!, { cliCommand: true });
    expect(rewritten).toContain(`${CLI_COMMAND} pair`);
    expect(output).toEqual({
      [key]: `Oder mit ${CLI_COMMAND} pair.`,
      [hashSource({
        source: rewritten,
        dataFormat: "MESSAGE_TREE",
      })]: `Oder mit ${CLI_COMMAND} pair.`,
    });
  });
});
