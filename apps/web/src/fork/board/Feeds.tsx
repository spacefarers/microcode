import { useAtomValue } from "@effect/atom-react";
import type { BoardFeedView } from "@t3tools/client-runtime/state/board-feeds";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { BoardFeedState, BoardPiece } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useEffectEvent } from "react";

import { Button } from "../../components/ui/button";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";

/**
 * Hears one feed for a piece. Being on screen is what keeps its script running, so a hidden window
 * drops this, and the server ends the script a while after the last viewer has.
 */
export function FeedLink(props: {
  piece: BoardPiece;
  main: EnvironmentThreadShell;
  name: string;
  onView: (view: BoardFeedView) => void;
}) {
  const { piece, main, name, onView } = props;
  const heard = useAtomValue(
    serverEnvironment.boardFeedLive({
      environmentId: main.environmentId,
      input: { threadId: piece.threadId, name, piece: piece.name },
    }),
  );
  const connected = useAtomValue(
    environmentPresentations.presentationsAtom,
    (all) => all.get(main.environmentId)?.connection.phase === "connected",
  );
  const view = AsyncResult.isSuccess(heard) ? heard.value : null;
  const hear = useEffectEvent(onView);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- passes what arrives on to the sandboxed page
  useEffect(() => {
    if (view === null) return;
    // The last the server said was "live", which it can't take back while it is out of reach.
    hear(connected ? view : { ...view, state: { ...view.state, status: "reconnecting" } });
  }, [view, connected]);
  return null;
}

/** States in which what a feed shows is not what is going on. */
export const isFeedDown = ({ status }: BoardFeedState) =>
  status === "reconnecting" || status === "blocked";

/** A feed's state in a few words, with the age of its last value wherever that is not "now". */
export function useFeedLine() {
  const gt = useGT();
  const messages = useMessages();
  const now = Date.parse(`${useNowMinute()}Z`);
  return ({ state, samples }: BoardFeedView) => {
    const last = samples.at(-1);
    const age =
      // "Just now" would only argue with a feed that says it is silent.
      last === undefined || last.at > now - 60_000
        ? null
        : formatRelativeTimeLabel(new Date(last.at).toISOString(), undefined, messages);
    switch (state.status) {
      case "live":
        return state.dropping ? gt`Live · too fast, some values left out` : gt`Live`;
      case "starting":
      case "idle":
        return age === null ? gt`Starting` : gt`Starting · last value ${{ age }}`;
      case "waiting":
        return age === null ? gt`Updated just now` : gt`Updated ${{ age }}`;
      case "quiet":
        return age === null ? gt`No new values lately` : gt`No new values · last ${{ age }}`;
      case "reconnecting":
        return age === null ? gt`Reconnecting` : gt`Reconnecting · last value ${{ age }}`;
      case "paused":
        return age === null ? gt`Paused` : gt`Paused · data from ${{ age }}`;
      case "blocked":
        return age === null ? gt`Not running` : gt`Not running · last value ${{ age }}`;
    }
  };
}

/** What a feed runs, how it does, and what the person can do about it. */
export function FeedControls(props: { view: BoardFeedView; main: EnvironmentThreadShell }) {
  const { feed, state } = props.view;
  const gt = useGT();
  const line = useFeedLine();
  const control = useAtomCommand(serverEnvironment.controlBoardFeed, { label: "change a feed" });
  const act = (action: "pause" | "resume" | "restart" | "remove") =>
    void control({
      environmentId: props.main.environmentId,
      input: { threadId: feed.threadId, name: feed.name, action },
    });
  return (
    <section className="flex flex-col gap-1.5">
      <p className="text-xs">
        <span className="font-medium">{feed.name}</span>{" "}
        <span className="text-muted-foreground">
          {[
            line(props.view),
            feed.everySeconds === null ? null : gt`every ${{ seconds: feed.everySeconds }} seconds`,
            feed.keep ? gt`runs all the time` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </p>
      <p className="text-muted-foreground text-xs">
        <T>Runs on the bot's machine, with this bot's access:</T>
      </p>
      <pre className="max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap wrap-anywhere">
        {feed.script}
      </pre>
      {state.error === null ? null : (
        <p className="text-warning text-xs whitespace-pre-wrap wrap-anywhere">{state.error}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {feed.paused ? null : (
          <Button size="xs" variant="outline" onClick={() => act("restart")}>
            <T>Start again</T>
          </Button>
        )}
        <Button size="xs" variant="outline" onClick={() => act(feed.paused ? "resume" : "pause")}>
          {feed.paused ? <T>Resume feed</T> : <T>Pause feed</T>}
        </Button>
        <Button size="xs" variant="outline" onClick={() => act("remove")}>
          <T>Remove feed</T>
        </Button>
      </div>
    </section>
  );
}
