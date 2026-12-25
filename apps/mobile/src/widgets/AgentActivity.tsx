// microcode: iOS Live Activities are removed; keep the shared payload types for AgentActivityWidget and Android ongoing notifications.
export type AgentActivityPhase =
  | "starting"
  | "running"
  | "waiting_for_approval"
  | "waiting_for_input"
  | "completed"
  | "failed"
  | "stale";

export interface AgentActivityRowProps {
  readonly environmentId: string;
  readonly threadId: string;
  readonly projectTitle: string;
  readonly threadTitle: string;
  readonly modelTitle: string;
  readonly phase: AgentActivityPhase;
  readonly status: string;
  readonly updatedAt: string;
  readonly deepLink: string;
}

/**
 * Copy for the widget extension, which runs without the app's catalogs. Count-keyed tables hold
 * one string per count.
 */
export interface AgentActivityText {
  readonly outOfDate: string;
  readonly failed: string;
  readonly done: string;
  readonly workFailed: string;
  readonly workCompleted: string;
  readonly statusOutOfDate: string;
  readonly approval: string;
  readonly input: string;
  readonly noActiveAgents: string;
  readonly activeAgents: Readonly<Record<string, string>>;
  readonly active: Readonly<Record<string, string>>;
  readonly needAttention: Readonly<Record<string, string>>;
  readonly needYou: Readonly<Record<string, string>>;
}

export interface AgentActivityProps {
  readonly text?: AgentActivityText;
  readonly title: string;
  readonly subtitle: string;
  readonly activeCount: number;
  readonly updatedAt: string;
  readonly activities: ReadonlyArray<AgentActivityRowProps>;
}
