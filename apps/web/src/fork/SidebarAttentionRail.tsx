import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type AttentionRailItem,
  type AttentionRailKind,
  selectAttentionRailItems,
} from "@t3tools/client-runtime/state/attention-rail";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { CircleHelpIcon, KeyRoundIcon, SirenIcon } from "lucide-react";

import { resolveThreadLastVisitedAt } from "../components/Sidebar.logic";
import { TopStatusIcon } from "../components/sidebar/SidebarThreadRow";
import { CollapsibleSectionHeader } from "../components/ui/collapsible-section-header";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { cn } from "../lib/utils";
import { environmentThreadShells } from "../state/threads";
import { revealThreadPopout } from "../threadPopoutStore";
import { useUiStateStore } from "../uiStateStore";
import { requestBotMessageJump } from "./botMessageJump";
import { hiddenPrimaryBotEnvironmentIdsAtom } from "./primaryBotVisibility";

const OPEN_KEY = "microcode:sidebar-attention-rail-open:v1";

function attentionKindLabel(gt: ReturnType<typeof useGT>, kind: AttentionRailKind): string {
  switch (kind) {
    case "page":
      return gt({ context: "attention rail kind: urgent bot page" })`Page`;
    case "approval":
      return gt({ context: "attention rail kind: tool permission approval" })`Approval`;
    case "secret":
      return gt({ context: "attention rail kind: secret or login request" })`Secret`;
    case "question":
      return gt({ context: "attention rail kind: open bot question" })`Question`;
    case "input":
      return gt({ context: "attention rail kind: agent input prompt" })`Input`;
    case "request":
      return gt({ context: "attention rail kind: guest message approval" })`Request`;
    case "limited":
      return gt({ context: "attention rail kind: provider usage limit" })`Limited`;
    case "failed":
      return gt({ context: "attention rail kind: unseen failed run" })`Failed`;
  }
}

function AttentionKindIcon({ kind }: { readonly kind: AttentionRailKind }) {
  switch (kind) {
    case "page":
      return <SirenIcon aria-hidden className="size-3.5 shrink-0 text-destructive-foreground" />;
    case "approval":
      return <TopStatusIcon icon="approval" className="text-warning-foreground" />;
    case "secret":
      return <KeyRoundIcon aria-hidden className="size-3.5 shrink-0 text-primary" />;
    case "question":
      return <CircleHelpIcon aria-hidden className="size-3.5 shrink-0 text-primary" />;
    case "input":
      return <TopStatusIcon icon="input" className="text-primary" />;
    case "request":
      return <TopStatusIcon icon="request" className="text-guest-foreground" />;
    case "limited":
      return <TopStatusIcon icon="failed" className="text-warning-foreground" />;
    case "failed":
      return <TopStatusIcon icon="failed" className="text-error-foreground" />;
  }
}

function AttentionRailRow(props: {
  readonly item: AttentionRailItem;
  readonly isActive: boolean;
  readonly hideRedundantPreview: boolean;
  readonly onActivate: (item: AttentionRailItem) => void;
}) {
  const gt = useGT();
  const { item, isActive, hideRedundantPreview, onActivate } = props;
  const kindLabel = attentionKindLabel(gt, item.kind);
  const showPreview = item.preview !== null && !hideRedundantPreview;
  return (
    <li className="list-none">
      <button
        type="button"
        aria-current={isActive ? "page" : undefined}
        className={cn(
          "flex w-full cursor-pointer flex-col rounded-md px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
          isActive
            ? "bg-sidebar-row-active text-sidebar-foreground"
            : "text-sidebar-foreground/90 hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
        )}
        onClick={() => onActivate(item)}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <AttentionKindIcon kind={item.kind} />
          <span className="min-w-0 flex-1 truncate text-sm font-medium" dir="auto">
            {item.title}
          </span>
          <span className="shrink-0 font-mono text-3xs uppercase tracking-wider text-sidebar-muted-foreground">
            {kindLabel}
          </span>
        </span>
        {showPreview ? (
          <span
            className="mt-0.5 line-clamp-2 ps-5 text-xs leading-snug wrap-anywhere text-sidebar-muted-foreground"
            dir="auto"
          >
            {item.preview}
          </span>
        ) : null}
      </button>
    </li>
  );
}

/**
 * Collapsible hairline rail at the top of the sidebar showing only blocked or stalled items.
 * Renders nothing (0px) when nothing is waiting on the user.
 */
export function SidebarAttentionRail(props: {
  readonly shown: boolean;
  readonly activeThreadRef: ScopedThreadRef | null;
  readonly excludedEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly now: string;
  readonly onOpen: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const threads = useAtomValue(environmentThreadShells.navigationThreadShellsAtom);
  const hiddenPrimaryEnvs = useAtomValue(hiddenPrimaryBotEnvironmentIdsAtom);
  const visited = useUiStateStore((state) => state.threadLastVisitedAtById);
  const [open, setOpen] = useLocalStorage(OPEN_KEY, true, Schema.Boolean);

  if (!props.shown) return null;

  const items = selectAttentionRailItems({
    threads,
    lastVisitedAtOf: (thread) =>
      resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        visited[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
      ),
    now: props.now,
    hiddenPrimaryEnvironmentIds: hiddenPrimaryEnvs,
    excludedEnvironmentIds: props.excludedEnvironmentIds,
  });

  if (items.length === 0) return null;

  const activeKey = props.activeThreadRef ? scopedThreadKey(props.activeThreadRef) : null;
  const countByThreadKey = new Map<string, number>();
  for (const item of items) {
    const key = scopedThreadKey(scopeThreadRef(item.thread.environmentId, item.thread.id));
    countByThreadKey.set(key, (countByThreadKey.get(key) ?? 0) + 1);
  }

  const activate = (item: AttentionRailItem) => {
    const ref = scopeThreadRef(item.thread.environmentId, item.thread.id);
    if (item.messageId !== null) requestBotMessageJump(ref, item.messageId);
    if (!revealThreadPopout(ref)) props.onOpen(ref);
  };

  return (
    <section
      data-testid="sidebar-attention-rail"
      aria-label={gt`Waiting on you`}
      className="shrink-0 pt-1 pb-1.5"
    >
      <CollapsibleSectionHeader
        expanded={open}
        tone="accent"
        accessory={
          <span className="shrink-0 font-mono text-2xs tabular-nums text-primary">
            {items.length}
          </span>
        }
        onClick={() => setOpen(!open)}
      >
        {gt({ context: "sidebar section: threads blocked waiting on the user" })`Waiting on you`}
      </CollapsibleSectionHeader>
      {open ? (
        <ul className="mt-0.5 ms-2 flex max-h-[32vh] flex-col gap-0.5 overflow-y-auto border-l-2 border-primary/65 ps-1.5">
          {items.map((item) => {
            const key = scopedThreadKey(scopeThreadRef(item.thread.environmentId, item.thread.id));
            const isActive = activeKey === key;
            return (
              <AttentionRailRow
                key={item.key}
                item={item}
                isActive={isActive}
                hideRedundantPreview={isActive && (countByThreadKey.get(key) ?? 0) === 1}
                onActivate={activate}
              />
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
