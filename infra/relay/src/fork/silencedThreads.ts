import type {
  RelayAgentActivityAggregateRow,
  RelayAgentActivityState,
} from "@t3tools/contracts/relay";

const threadKey = (thread: { readonly environmentId: string; readonly threadId: string }) =>
  JSON.stringify([thread.environmentId, thread.threadId]);

/** The rows that may alert: all but threads their server published with `alert: false`. */
export function alertableRows(
  rows: ReadonlyArray<RelayAgentActivityAggregateRow>,
  states: ReadonlyArray<RelayAgentActivityState>,
): ReadonlyArray<RelayAgentActivityAggregateRow> {
  const silenced = new Set(states.filter((state) => state.alert === false).map(threadKey));
  return rows.filter((row) => !silenced.has(threadKey(row)));
}
