import { PRODUCT_NAME } from "@t3tools/shared/productIdentity";

import { cn } from "../lib/utils";

// microcode: Microcode's wordmark, the product name in lowercase in the mono face followed by a
// block cursor in the accent (assets/microcode/wordmark-on-*.svg). It replaces upstream's
// mark-plus-"Code" lockups.
export function MicrocodeWordmark({
  className,
  textClassName,
  cursorClassName = "bg-primary",
}: {
  readonly className?: string;
  readonly textClassName?: string;
  readonly cursorClassName?: string;
}) {
  return (
    <span
      aria-label={PRODUCT_NAME}
      className={cn(
        "inline-flex min-w-0 items-baseline font-mono font-medium tracking-tight",
        className,
      )}
      role="img"
    >
      <span className={cn("truncate", textClassName)}>{PRODUCT_NAME.toLowerCase()}</span>
      <span
        aria-hidden
        className={cn("ml-[0.1em] inline-block h-[1ex] w-[0.25em] shrink-0", cursorClassName)}
      />
    </span>
  );
}
