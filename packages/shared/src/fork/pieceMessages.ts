/** What the app and the page of a piece say to each other, by `method`. */
export const PIECE = {
  /** To the page: what it loaded and saved last, here or on another device. */
  news: "board/news",
  /** To the page: what came of one of its requests. */
  answer: "board/answer",
  /** To the page: what one of its feeds printed. */
  heard: "board/heard",
  /** To the page: what the app knows of the bot. */
  bot: "board/bot",
  /** From the page: a request, what a load gave, a value to keep, a mistake, or its first loads done. */
  request: "board/request",
  loaded: "board/loaded",
  save: "board/save",
  error: "board/error",
  settled: "board/settled",
  /** From the page: its component is on show, so its height is that of the content. */
  drawn: "board/drawn",
  /** From the page: which of its loads are on show. */
  lives: "board/lives",
  /** From the page: open one of the bot's threads in the app. */
  open: "board/open",
} as const;

export const PIECE_ERROR_CHARS = 300;
