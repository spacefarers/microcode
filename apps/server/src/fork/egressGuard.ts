// oxlint-disable effecttsgo/global-console, effecttsgo/extends-native-error -- Installed from binMain before any Effect runtime exists; callers see a plain network failure.
// microcode: blocks upstream phone-home endpoints (@t3tools/shared/fork/phoneHomeDenylist)
// process-wide. fetch checks full URLs; net/tls connect check hosts, which also covers every
// undici dispatcher (including a later setGlobalDispatcher) and node:http. Blocked requests fail
// like network errors.
import * as NodeModule from "node:module";
import type * as NodeNet from "node:net";
import type * as NodeTls from "node:tls";

import {
  deniedEgressHost,
  deniedEgressRule,
  type EgressRule,
} from "@t3tools/shared/fork/phoneHomeDenylist";
import { PRODUCT_NAME } from "@t3tools/shared/productIdentity";

const GUARD_INSTALLED = Symbol.for("microcode.egressGuard.installed");

export type EgressReport = (rule: EgressRule, target: string) => void;

export class EgressBlockedError extends Error {
  readonly code = "MICROCODE_EGRESS_BLOCKED";
  readonly rule: EgressRule;
  readonly target: string;
  constructor(rule: EgressRule, target: string) {
    super(`${PRODUCT_NAME} blocked a request to ${target} (${rule.id}: ${rule.reason}).`);
    this.name = "EgressBlockedError";
    this.rule = rule;
    this.target = target;
  }
}

function requestUrl(input: unknown): URL | undefined {
  try {
    if (typeof input === "string") return new URL(input);
    if (input instanceof URL) return input;
    if (typeof input === "object" && input !== null && "url" in input) {
      return typeof input.url === "string" ? new URL(input.url) : undefined;
    }
  } catch {
    // Relative or invalid URLs fail inside fetch itself.
  }
  return undefined;
}

/** A fetch that rejects denied URLs the way fetch rejects an unreachable host. */
export function guardFetch(fetchFn: typeof fetch, report: EgressReport): typeof fetch {
  const guarded = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = requestUrl(input);
    const rule = url === undefined ? undefined : deniedEgressRule(url);
    if (rule === undefined || url === undefined) return fetchFn(input, init);
    const target = `${url.protocol}//${url.host}${url.pathname}`;
    report(rule, target);
    return Promise.reject(
      new TypeError("fetch failed", { cause: new EgressBlockedError(rule, target) }),
    );
  };
  return guarded as typeof fetch;
}

/** The host a `net.connect`/`tls.connect` call reaches, or undefined for IPC paths. */
export function connectTarget(args: ReadonlyArray<unknown>): string | undefined {
  const [first, second] = args;
  if (typeof first === "object" && first !== null) {
    const options = first as { readonly host?: unknown; readonly servername?: unknown };
    // TLS verifies the servername, so it names the real destination even behind an IP host.
    if (typeof options.servername === "string" && options.servername !== "") {
      return options.servername;
    }
    return typeof options.host === "string" ? options.host : undefined;
  }
  if (typeof first === "number" || (typeof first === "string" && /^\d+$/.test(first))) {
    return typeof second === "string" ? second : undefined;
  }
  return undefined;
}

type ConnectFunction = (...args: Array<never>) => NodeNet.Socket;

function guardConnect<F extends ConnectFunction>(
  connect: F,
  makeSocket: () => NodeNet.Socket,
  report: EgressReport,
): F {
  const guarded = function (this: unknown, ...args: Parameters<F>) {
    const host = connectTarget(args);
    const rule = host === undefined ? undefined : deniedEgressHost(host);
    if (rule === undefined || host === undefined) return connect.apply(this, args);
    report(rule, host);
    // Callers attach their error listeners after connect returns.
    const socket = makeSocket();
    process.nextTick(() => socket.destroy(new EgressBlockedError(rule, host)));
    return socket;
  };
  return guarded as unknown as F;
}

function logOncePerTarget(): EgressReport {
  const logged = new Set<string>();
  return (rule, target) => {
    const host = target.replace(/^[a-z]+:\/\//, "").split("/")[0] ?? target;
    const key = `${rule.id} ${host}`;
    if (logged.has(key)) return;
    logged.add(key);
    console.warn(`[microcode] egress guard blocked ${target} (${rule.id}: ${rule.reason})`);
  };
}

/** Installs both layers once per process; later calls do nothing. */
export function installEgressGuard(report: EgressReport = logOncePerTarget()): void {
  const globals = globalThis as typeof globalThis & { [GUARD_INSTALLED]?: true };
  if (globals[GUARD_INSTALLED]) return;
  globals[GUARD_INSTALLED] = true;

  if (typeof globalThis.fetch === "function") {
    globalThis.fetch = guardFetch(globalThis.fetch, report);
  }

  // The CommonJS exports objects are the ones undici and node:http call through; ESM namespace
  // bindings are read-only, so they are synced afterwards.
  const requireBuiltin = NodeModule.createRequire(import.meta.url);
  const net = requireBuiltin("node:net") as typeof NodeNet;
  const tls = requireBuiltin("node:tls") as typeof NodeTls;
  const makeSocket = () => new net.Socket();
  const guardedNetConnect = guardConnect(net.connect, makeSocket, report);
  net.connect = guardedNetConnect;
  net.createConnection = guardedNetConnect;
  tls.connect = guardConnect(tls.connect, makeSocket, report);
  NodeModule.syncBuiltinESMExports();
}
