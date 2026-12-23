/** How a bot or one of its threads does, in the words code on a section uses. */
export type PieceBotStatus = "working" | "waiting" | "failed" | "done";

/** What the app knows of a bot, for the code in its section: `useBot()`. */
export interface PieceBot {
  readonly name: string;
  /** `waiting` is on the person. */
  readonly status: PieceBotStatus;
  /** The status in the person's language. */
  readonly label: string;
  /** Its latest answer, as Markdown. */
  readonly answer: string | null;
  /** The `name: value` lines of its replies. */
  readonly values: ReadonlyArray<{ readonly name: string; readonly value: string }>;
  /** The threads it runs, newest activity first. */
  readonly threads: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly status: PieceBotStatus;
    readonly label: string;
    readonly startedAt: string;
    readonly activeAt: string;
  }>;
}
