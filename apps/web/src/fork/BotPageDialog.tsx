import { part, plural, T, useGT, useMessages } from "gt-react";
import { SirenIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Textarea } from "../components/ui/textarea";
import { useClientSettings } from "../hooks/useSettings";
import { formatUpcomingTimestamp } from "../timestampFormat";
import type { OpenBotPage } from "./botPages";

/** A click this soon was aimed at whatever the dialog covered. */
const ARMED_AFTER_MS = 600;

/**
 * A bot's urgent ask, over whatever is open. It arrives while the person may be typing, so it
 * takes neither focus nor keys, and only a deliberate click or a typed answer closes it.
 */
export function BotPageDialog(props: {
  open: Pick<OpenBotPage, "bot" | "page">;
  /** Other bots' pages behind this one. */
  more: number;
  canAnswer: boolean;
  onAnswer: (text: string) => Promise<void>;
  onSilence: () => Promise<void>;
  onOpen: () => void;
}) {
  const { more, canAnswer } = props;
  const { bot, page } = props.open;
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [shownAt] = useState(() => Date.now());
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const popupRef = useRef<HTMLDivElement>(null);

  const act = (run: () => Promise<void> | void) => {
    if (busy || Date.now() - shownAt < ARMED_AFTER_MS) return;
    setBusy(true);
    void Promise.resolve(run()).then(() => setBusy(false));
  };
  const answer = (text: string) => {
    const trimmed = text.trim();
    if (trimmed !== "") act(() => props.onAnswer(trimmed));
  };

  return (
    <Dialog
      open
      modal={false}
      onOpenChange={(_open, details) => {
        // Escape and outside presses belong to what the person was doing, never to this ask.
        details.cancel();
        details.allowPropagation();
      }}
    >
      <DialogPopup
        ref={popupRef}
        className="sm:max-w-lg"
        showCloseButton={false}
        // Typing goes on where it was. With nothing focused, screen readers land on the dialog.
        initialFocus={() => {
          const { activeElement, body } = popupRef.current?.ownerDocument ?? document;
          return activeElement === null || activeElement === body ? popupRef.current : false;
        }}
      >
        <DialogHeader>
          <DialogDescription>
            <span className="flex items-center gap-2">
              <SirenIcon aria-hidden className="size-4 shrink-0 text-destructive-foreground" />
              <span className="min-w-0 truncate" dir="auto">
                {gt`${{ bot }} needs an answer now`}
              </span>
            </span>
          </DialogDescription>
          <DialogTitle role="alert">
            <span className="wrap-anywhere" dir="auto">
              {page.question}
            </span>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <dl className="flex flex-col gap-3 text-sm wrap-anywhere">
              <div>
                <dt className="text-muted-foreground">
                  <T>Why now</T>
                </dt>
                <dd dir="auto">{page.why}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {gt`Without an answer by ${{ time: formatUpcomingTimestamp(page.answerBy, timestampFormat, shownAt, undefined, m) }}`}
                </dt>
                <dd dir="auto">{page.ifNoAnswer}</dd>
              </div>
            </dl>
            {canAnswer ? (
              <>
                {page.choices ? (
                  <div className="flex flex-wrap gap-2">
                    {page.choices.map((choice) => (
                      <Button
                        key={choice}
                        variant="outline"
                        disabled={busy}
                        onClick={() => answer(choice)}
                      >
                        <span dir="auto">{choice}</span>
                      </Button>
                    ))}
                  </div>
                ) : null}
                <Textarea
                  aria-label={gt`Your answer to ${{ bot }}`}
                  placeholder={gt`Type an answer`}
                  dir="auto"
                  rows={2}
                  disabled={busy}
                  value={reply}
                  onChange={(event) => setReply(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.shiftKey) return;
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                    event.preventDefault();
                    answer(reply);
                  }}
                />
              </>
            ) : null}
            {more > 0 ? (
              <p className="text-muted-foreground text-xs">
                {gt`${plural({ more }, { one: part`${{ more }} more bot is waiting`, other: part`${{ more }} more bots are waiting` })}`}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={() => act(props.onOpen)}>
            {gt({ context: "button, opens the bot's conversation" })`Open`}
          </Button>
          {canAnswer ? (
            <>
              <Button variant="outline" disabled={busy} onClick={() => act(props.onSilence)}>
                {gt({ context: "button, stops an urgent alert without answering it" })`Got it`}
              </Button>
              <Button disabled={busy || reply.trim() === ""} onClick={() => answer(reply)}>
                {gt({ context: "verb, sends an answer" })`Send`}
              </Button>
            </>
          ) : null}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
