import { createFileRoute } from "@tanstack/react-router";

import { BoardPage } from "../fork/board/BoardPage";

export const Route = createFileRoute("/_chat/board")({
  /** `locate`: the card to pan to and highlight, as a bot's menu asks. */
  validateSearch: (raw: Record<string, unknown>): { locate?: string | undefined } => ({
    locate: typeof raw.locate === "string" ? raw.locate : undefined,
  }),
  component: BoardPage,
});
