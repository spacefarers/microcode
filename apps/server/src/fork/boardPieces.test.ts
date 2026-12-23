import * as Result from "effect/Result";
import { expect, it } from "vite-plus/test";

import { siteHost } from "./boardPieces.ts";
import { cleanJson } from "./cleanJson.ts";
import { codeProblem, compileCode, editCode } from "./pieceCode.ts";
import { toolTarget } from "./pieceRequests.ts";

it("takes credentials out of data wherever they hide, and leaves the JSON whole", () => {
  const token = `ghp_${"a1B2".repeat(9)}`;
  expect(
    cleanJson({
      log: `env:\n${token}`,
      remote: "ssh://git@github.com/o/r.git",
      db: ["postgres://user:pw@host/db"],
      ahead: 3,
    }),
  ).toEqual(
    Result.succeed({
      log: "env:\n[redacted]",
      remote: "ssh://git@github.com/o/r.git",
      db: ["[redacted]"],
      ahead: 3,
    }),
  );
  let deep: unknown = 1;
  for (let depth = 0; depth < 5000; depth += 1) deep = [deep];
  expect(Result.isFailure(cleanJson(deep))).toBe(true);
});

it("edits code only where the change is plain", () => {
  expect(editCode("a b a", [{ find: "b", replace: "$&c" }])).toEqual(Result.succeed("a $&c a"));
  expect(Result.isFailure(editCode("a b a", [{ find: "a", replace: "c" }]))).toBe(true);
  expect(Result.isFailure(editCode("a", [{ find: "z", replace: "c" }]))).toBe(true);
});

it("tells the bot what its code gets wrong before the person sees it", () => {
  const none = { sites: [], tools: [], feeds: [] };
  const code = `fetch("https://api.acme.dev/x"); callTool("t3_thread_list")`;
  expect(codeProblem(code, none)).toContain("api.acme.dev");
  expect(codeProblem(code, { ...none, sites: ["api.acme.dev"] })).toContain("t3_thread_list");
  expect(
    codeProblem(code, { ...none, sites: ["api.acme.dev"], tools: ["t3_thread_list"] }),
  ).toBeNull();
  expect(codeProblem(`useFeed<Load>("gpu")`, none)).toContain("feeds");
  expect(codeProblem("localStorage.a = 1", none)).toContain("useSaved");
});

it("compiles one component, and says where and why it cannot", () => {
  const card = (body: string) => `export default function Card() { ${body} }`;
  const why = (code: string) => Result.getOrElse(Result.flip(compileCode(code)), () => "fine");
  expect(
    why(`import { useState } from "react";
import { Chart, type Tone } from "board";
type Row = { a: number };
const pick = <T,>(rows: readonly T[]) => rows[0]!;
${card("const [n] = useState<number>(1); return <><Chart values={[n, pick([{ a: 1 }] satisfies Row[]).a]} />&nbsp;</>;")}`),
  ).toBe("fine");
  expect(why(card("return <p>\n<b>hi</p>;"))).toContain("line 2");
  expect(why(card("const a = 1; const a = 2; return a;"))).toContain("already been declared");
  expect(why(`import { LineChart } from "recharts"; ${card("return <LineChart />;")}`)).toContain(
    "recharts",
  );
  expect(why(`import { Gauge } from "board"; ${card("return null;")}`)).toContain("no Gauge");
  expect(why("<div>hello</div>")).toContain("not an HTML page");
  expect(why("function Card() { return null; }")).toContain("export default");
});

it("takes a site as the one host requests are checked against", () => {
  expect(siteHost("API.github.com")).toBe("api.github.com");
  expect(siteHost("https://api.github.com/repos")).toBe("api.github.com");
  for (const odd of ["*.github.com", "http://a.dev", "localhost", "https://a.dev@b", "[::1]", ""])
    expect(siteHost(odd)).toBeNull();
});

it("knows a tool by any name its bot has for it", () => {
  const own = { server: null, tool: "t3_thread_list" };
  expect(toolTarget("t3_thread_list")).toEqual(own);
  expect(toolTarget("mcp__t3-code__t3_thread_list")).toEqual(own);
  expect(toolTarget("mcp__linear__ListIssues")).toEqual({ server: "linear", tool: "ListIssues" });
  expect(toolTarget("linear/ListIssues")).toEqual({ server: "linear", tool: "ListIssues" });
});
