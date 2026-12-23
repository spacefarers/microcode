/** What the app and the page of a piece say to each other, by `method`. */
export const PIECE = {
  /** To the page: what it loaded and saved last, here or on another device. */
  news: "board/news",
  /** To the page: what came of one of its requests. */
  answer: "board/answer",
  /** To the page: what one of its feeds printed. */
  heard: "board/heard",
  /** From the page: a request, what a load gave, a value to keep, a mistake, or its first loads done. */
  request: "board/request",
  loaded: "board/loaded",
  save: "board/save",
  error: "board/error",
  settled: "board/settled",
} as const;

export const PIECE_ERROR_CHARS = 300;
