// The library a piece's component runs on, built on its own into the page of each piece by
// scripts/fork/build-piece-runtime.ts. A change here that would break a card written before it needs
// another version beside this one: see pieceRuntime.ts in packages/shared.
import type { PieceSetup } from "@t3tools/shared/fork/piecePage";
import * as React from "react";
import { createRoot } from "react-dom/client";

import * as components from "./components";
import * as host from "./host";

const { Component, useEffect, useEffectEvent, useState, useSyncExternalStore } = React;
const useVersion = () => useSyncExternalStore(host.subscribe, host.getVersion);

/**
 * Loads data now and every `every` seconds while the Board is open. What it loaded last is there at
 * once the next time, with what went wrong since.
 */
function useLive<T>(name: string, load: () => Promise<T> | T, { every = 0 } = {}) {
  useVersion();
  const loadNow = useEffectEvent(load);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds a timer that loads while mounted
  useEffect(() => host.keepLive(String(name), () => loadNow(), every), [name, every]);
  const result = host.resultOf(String(name));
  return {
    data: (result?.data ?? undefined) as T | undefined,
    error: result?.error ?? null,
    at: result?.checkedAt ? new Date(result.checkedAt) : null,
  };
}

const NONE = { history: [], times: [], status: "starting", error: null } as const;
/** All the recent values of a feed, oldest first, and how the feed does. */
function useFeed(name: string) {
  useVersion();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- held while mounted: what a picture waits for
  useEffect(() => {
    host.wantedFeeds.add(name);
    return () => void host.wantedFeeds.delete(name);
  }, [name]);
  const feed = host.feedOf(name) ?? NONE;
  return { ...feed, latest: feed.history.at(-1) };
}

/** `useState` that is kept, and is the same on every device. */
function useSaved<T>(key: string, initial: T) {
  useVersion();
  // One function for good, as that of `useState` is: this file is built without the compiler.
  const [set] = useState(() => (next: T | ((value: T) => T)) => {
    const current = (host.savedOf(key) ?? initial) as T;
    host.keepSaved(key, typeof next === "function" ? (next as (value: T) => T)(current) : next);
  });
  return [(host.savedOf(key) ?? initial) as T, set] as const;
}

const DRAWING = "drawing";
/** Says what went wrong instead of drawing, and tries again with whatever data comes next. */
class Boundary extends Component<
  { version: number; children: React.ReactNode },
  { error: unknown; version: number }
> {
  override state = { error: undefined as unknown, version: 0 };
  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error("It threw nothing.") };
  }
  static getDerivedStateFromProps({ version }: { version: number }, state: { version: number }) {
    return version === state.version ? null : { version, error: undefined };
  }
  override componentDidCatch(error: unknown) {
    host.fail(DRAWING, error);
  }
  override componentDidUpdate() {
    if (this.state.error === undefined) host.works(DRAWING);
  }
  override render() {
    return this.state.error === undefined ? this.props.children : null;
  }
}

function Root({ piece: Piece }: { piece: React.ComponentType }) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the page around it that all of it is there
  useEffect(host.begin, []);
  return (
    <Boundary version={useVersion()}>
      <Piece />
    </Boundary>
  );
}

const board = { ...components, useLive, useFeed, useSaved, callTool: host.callTool };
const modules: Record<string, object> = { react: { ...React, default: React }, board };
// Everything is there without an import too, which is what bots forget most.
for (const [name, value] of Object.entries({ ...React, React, ...board }))
  if (name !== "default" && !(name in window)) Object.assign(window, { [name]: value });

/** Called by the page with the compiled module. */
function runPiece(
  define: (
    require: (name: string) => object,
    module: { exports: Record<string, unknown> },
    exports: Record<string, unknown>,
  ) => void,
  setup: PieceSetup,
) {
  const element = document.createElement("div");
  const style = document.createElement("style");
  style.textContent = components.COMPONENT_CSS;
  document.head.append(style);
  document.body.append(element);
  host.connect(setup, () => {
    const module = { exports: {} as Record<string, unknown> };
    try {
      define(
        (name) => {
          const found = modules[name];
          if (found === undefined) throw new Error(`There is no "${name}" to import here.`);
          return found;
        },
        module,
        module.exports,
      );
      const piece = module.exports.default;
      if (typeof piece !== "function" && (typeof piece !== "object" || piece === null))
        throw new Error("The code has no component to show: export one as default.");
      // The boundary says what went wrong, once, and not with the library's own lines.
      createRoot(element, { onCaughtError: () => {} }).render(
        <Root piece={piece as React.ComponentType} />,
      );
    } catch (error) {
      host.fail(DRAWING, error);
      host.begin();
    }
  });
}
Object.defineProperty(window, "runPiece", { value: runPiece });
