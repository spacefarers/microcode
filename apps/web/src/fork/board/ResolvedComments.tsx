import { T, useGT, useMessages } from "gt-react";

import { Button } from "../../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import type { Pin } from "./BoardPins";

/** The way back for comments that left the canvas, resolved by hand or by themselves, newest first. */
export function ResolvedComments(props: {
  pins: readonly Pin[];
  /** The bot whose thread the comment is in. */
  nameOf: (pin: Pin) => string | undefined;
  onReopen: (pin: Pin) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  if (props.pins.length === 0) return null;
  const pins = props.pins.toSorted((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0));
  return (
    <Popover>
      <PopoverTrigger
        render={<Button size="sm" variant="ghost" className="pointer-events-auto" />}
      >{gt`${{ count: pins.length }} resolved`}</PopoverTrigger>
      <PopoverPopup side="top" align="end" width="md" padding="compact">
        <ul className="max-h-80 overflow-y-auto text-sm">
          {pins.map((pin) => (
            <li key={pin.id} className="flex items-start gap-3 py-1.5">
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 wrap-anywhere">
                  {pin.about ?? pin.quote ?? gt`Comment`}
                </p>
                <p className="text-muted-foreground text-xs">
                  {[
                    props.nameOf(pin),
                    pin.resolvedAt === undefined
                      ? null
                      : formatRelativeTimeLabel(
                          new Date(pin.resolvedAt).toISOString(),
                          undefined,
                          messages,
                        ),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <Button size="xs" variant="outline" onClick={() => props.onReopen(pin)}>
                <T>Reopen</T>
              </Button>
            </li>
          ))}
        </ul>
      </PopoverPopup>
    </Popover>
  );
}
