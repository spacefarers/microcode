import {
  createEnvironmentRpcCommand,
  runAtomCommand,
  settlePromise,
} from "@t3tools/client-runtime/state/runtime";
import { type DesktopComputerPresence, type EnvironmentId, WS_METHODS } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { randomUUID } from "../lib/utils";
import { environmentSummaries } from "../state/presentation";
import { serverEnvironment } from "../state/server";

const CLIENT_ID_KEY = "microcode:computer-presence-client:v1";
/** How often continued input is worth telling a server. */
const REPORT_INTERVAL_MS = 30_000;

const reportPresence = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "web:bots:report-presence",
  tag: WS_METHODS.botsReportPresence,
  // An older report must not land after a newer one.
  concurrency: { mode: "latest", key: ({ environmentId }) => environmentId },
});

/** Connected environments that want to know whether the person is at a computer. */
const listeningEnvironmentIdsAtom = Atom.make((get) => {
  const next = get(environmentSummaries.connectedEnvironmentIdsAtom).filter(
    (id) =>
      get(serverEnvironment.configValueAtom(id))?.environment.capabilities.botNotifications ===
      true,
  );
  const previous = Option.getOrNull(get.self<readonly EnvironmentId[]>());
  return previous?.length === next.length && next.every((id, index) => id === previous[index])
    ? previous
    : next;
});

/** One id per browser profile, so two computers never overwrite each other. */
function clientId(): string {
  const fresh = randomUUID();
  try {
    const saved = window.localStorage.getItem(CLIENT_ID_KEY);
    if (saved) return saved;
    window.localStorage.setItem(CLIENT_ID_KEY, fresh);
  } catch {
    // Without storage the id lasts as long as the page.
  }
  return fresh;
}

type PresenceSource = {
  /** Where the person is now, or null while nothing shows they were here. */
  readonly read: () => Promise<DesktopComputerPresence | null>;
  readonly subscribe: (listener: (presence: DesktopComputerPresence) => void) => () => void;
};

/**
 * Presence in a plain browser: mouse, trackpad and keyboard input in the page. A touch says
 * nothing, since a phone's browser is where the person reads a push, not a computer they are at.
 */
function pageInputSource(): PresenceSource {
  let inputAtMs: number | null = null;
  let pointer = "";
  return {
    read: async () =>
      inputAtMs === null ? null : { idleSeconds: (Date.now() - inputAtMs) / 1_000, locked: false },
    subscribe: (listener) => {
      if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return () => {};
      let reportedAtMs = -Infinity;
      const onInput = (event: Event) => {
        if (!event.isTrusted) return;
        if (event instanceof PointerEvent) {
          if (event.pointerType !== "mouse") return;
          // Browsers also send a move when the page shifts under a resting pointer.
          const at = `${event.screenX}:${event.screenY}`;
          if (event.type === "pointermove" && at === pointer) return;
          pointer = at;
        }
        inputAtMs = Date.now();
        if (inputAtMs - reportedAtMs < REPORT_INTERVAL_MS) return;
        reportedAtMs = inputAtMs;
        listener({ idleSeconds: 0, locked: false });
      };
      const options = { capture: true, passive: true };
      const events = ["pointermove", "pointerdown", "wheel", "keydown"] as const;
      for (const event of events) window.addEventListener(event, onInput, options);
      return () => {
        for (const event of events) window.removeEventListener(event, onInput, options);
      };
    },
  };
}

/** Tells every connected server when the person last used this computer. */
export function startComputerPresenceReports(registry: AtomRegistry.AtomRegistry): () => void {
  const id = clientId();
  const source = window.desktopBridge?.computerPresence ?? pageInputSource();
  const send = (environmentIds: readonly EnvironmentId[], presence: DesktopComputerPresence) => {
    for (const environmentId of environmentIds) {
      void runAtomCommand(
        registry,
        reportPresence,
        { environmentId, input: { ...presence, clientId: id } },
        { reportFailure: false },
      );
    }
  };
  let listening: readonly EnvironmentId[] = [];
  const unsubscribeEnvironments = registry.subscribe(
    listeningEnvironmentIdsAtom,
    (next) => {
      const joined = next.filter((environmentId) => !listening.includes(environmentId));
      listening = next;
      if (joined.length === 0) return;
      void settlePromise(() => source.read()).then((presence) => {
        if (presence._tag === "Success" && presence.value !== null) send(joined, presence.value);
      });
    },
    { immediate: true },
  );
  const unsubscribeSource = source.subscribe((presence) => send(listening, presence));
  return () => {
    unsubscribeEnvironments();
    unsubscribeSource();
  };
}
