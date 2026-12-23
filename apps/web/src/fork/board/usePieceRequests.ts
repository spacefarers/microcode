import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { type BoardPiece, BoardPieceError, type BoardPieceRequest } from "@t3tools/contracts";
import type { PieceOutcome } from "@t3tools/shared/fork/piecePage";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { type RefObject, useRef } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

/** What the person cannot take in before allowing it is not offered. */
const REVIEW_CHARS = 2_000;
const REVIEW_LINES = 40;
/** Text as it is, with whatever could hide or reorder part of it spelled out. */
const plainly = (text: string) =>
  text.replace(
    /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Zl}\p{Zp}\u2800]/gu,
    (hidden) => `\\u{${hidden.codePointAt(0)!.toString(16)}}`,
  );
const isBoardPieceError = Schema.is(BoardPieceError);

/** Whether the person has just pressed inside this very page, which no page can bring about itself. */
export const isPressedIn = (frame: Element | null) =>
  frame !== null &&
  document.activeElement === frame &&
  navigator.userActivation?.isActive !== false;

/**
 * Passes a page's requests to the server, which decides whether its bot declared them. What would
 * change something is put to the person first, in a dialog of the app that no page can draw or press,
 * and only when they have just pressed inside that very page: a page cannot take the keyboard by
 * itself (see frameFocus.ts), and the dialog takes it away again, so one press gives one dialog.
 */
export function usePieceRequests(
  { threadId, name, writtenAt }: BoardPiece,
  main: EnvironmentThreadShell,
  frame: RefObject<HTMLIFrameElement | null>,
) {
  const gt = useGT();
  const send = useAtomCommand(serverEnvironment.requestForBoardPiece, {
    label: "load a card's data",
    reportFailure: false,
  });
  const asking = useRef(false);
  return async (request: BoardPieceRequest | null): Promise<PieceOutcome> => {
    if (request === null) return { error: gt`That is not something a card can ask for.` };
    if (document.visibilityState !== "visible")
      return { error: gt`The Board is not on screen.`, notNow: true };
    const pressed = isPressedIn(frame.current);
    const ask = async (confirmed: boolean): Promise<PieceOutcome> => {
      const result = await send({
        environmentId: main.environmentId,
        input: { threadId, name, writtenAt, request, confirmed },
      });
      if (result._tag === "Success") return { answer: result.value };
      const failure = squashAtomCommandFailure(result);
      return isBoardPieceError(failure)
        ? { error: failure.message, notNow: failure.notNow === true }
        : // The connection, not the card: it is tried again once that is back.
          { error: gt`This machine cannot be reached.`, notNow: true };
    };
    const first = await ask(false);
    if ("error" in first || first.answer.kind !== "confirm") return first;
    if (!pressed || asking.current)
      return { error: gt`Changing something needs your click.`, declined: true };
    const text = plainly(
      `${first.answer.what}\n${JSON.stringify(request.kind === "call" ? request.input : (request.body ?? ""), null, 2)}`,
    );
    if (text.length > REVIEW_CHARS || text.split("\n").length > REVIEW_LINES)
      return { error: gt`That is too long to review.` };
    asking.current = true;
    const allowed = await requestConfirmDialog(
      `${gt`Allow "${{ name }}" on the card of ${{ bot: main.group?.name ?? main.title }} to do this?`}\n\n${text}`,
    );
    asking.current = false;
    return allowed === true ? ask(true) : { error: gt`You did not allow it.`, declined: true };
  };
}
