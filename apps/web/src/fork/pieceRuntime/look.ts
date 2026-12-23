// A bot's whole section in one page, for the picture the bot gets of it. Each piece runs in the same
// page as on the Board; what they ask for goes over this page's one address instead of the app.
import { PIECE } from "@t3tools/shared/fork/pieceMessages";
import type { SectionLook } from "@t3tools/shared/fork/piecePage";
import { layoutSection, type Size } from "@t3tools/shared/fork/sectionLayout";

const HEIGHT = "ui/notifications/size-changed";
const THEME = "ui/notifications/host-context-changed";
const FRAME = "board/frame";
/** Before the browser stops waiting, so a slow load does not pass for a blank section. */
const GIVE_UP_MS = 9000;

function runLook({ path, pieces }: SectionLook) {
  const post = (params: unknown): Promise<Record<string, unknown>> =>
    fetch(path, { method: "POST", body: JSON.stringify(params) }).then((response) =>
      response.json(),
    );
  const css = document.getElementById("t3-theme")?.textContent ?? "";
  const variables = Object.fromEntries(
    [...css.matchAll(/(--[a-z0-9-]+):([^;}]*)/g)].map(([, name, value]) => [name, value]),
  );
  const theme = /color-scheme:light/.test(css) ? "light" : "dark";
  document.documentElement.style.padding = "0";

  const sizes = new Map<string, Size>();
  const frames = new Map<string, HTMLIFrameElement>();
  const open = new Set(pieces.map(({ name }) => name));
  let done = () => {};
  Object.defineProperty(window, "pieceSettled", {
    value: new Promise<void>((resolve) => {
      done = resolve;
    }),
  });
  const place = () => {
    const laid = layoutSection(pieces, (name) => sizes.get(name)!);
    for (const [name, frame] of laid.frames)
      Object.assign(frames.get(name)!.style, {
        left: `${frame.x}px`,
        top: `${frame.y}px`,
        width: `${frame.w}px`,
        height: `${frame.h}px`,
      });
    // A section wider than the picture is shown smaller, never cut.
    const zoom = Math.min(1, window.innerWidth / laid.size.w || 1);
    Object.assign(document.body.style, {
      position: "relative",
      width: `${laid.size.w}px`,
      height: `${laid.size.h}px`,
      zoom: String(zoom),
    });
  };
  const settled = (name: string) => {
    open.delete(name);
    // A moment for heights and pushed pieces to follow what came last.
    if (open.size === 0) setTimeout(done, 200);
  };
  setTimeout(() => {
    for (const name of open)
      console.error(`${name}: still loading after ${GIVE_UP_MS / 1000} seconds`);
    done();
  }, GIVE_UP_MS);

  addEventListener("message", (event: MessageEvent) => {
    const piece = pieces.find(({ name }) => frames.get(name)?.contentWindow === event.source);
    if (!piece) return;
    const { name } = piece;
    const { method, params } = (event.data ?? {}) as {
      method?: string;
      // From the very pages this one made, whose bot is the only one who sees the picture.
      params: any;
    };
    const size = sizes.get(name)!;
    const answer = (message: unknown) => frames.get(name)?.contentWindow?.postMessage(message, "*");
    if (method === HEIGHT && !(piece.backdrop && pieces.length > 1)) {
      sizes.set(name, { ...size, h: Math.ceil(params.height) });
      place();
    }
    if (method === FRAME && params.type === "width" && params.width > size.w) {
      sizes.set(name, { ...size, w: Math.min(piece.maxWidth, Math.ceil(params.width)) });
      place();
    }
    if (method === PIECE.error && params.message) console.error(`${name}: ${params.message}`);
    if (method === PIECE.settled) settled(name);
    if (method === PIECE.loaded) {
      const { error } = params.outcome;
      if (error) console.error(`${name}: ${params.live}: ${error}`);
      void post({ name, loaded: params }).then(({ error: refused }) => {
        if (refused) console.error(`${name}: ${String(refused)}`);
      });
    }
    if (method === PIECE.request)
      void post({ name, request: params.request }).then((outcome) =>
        answer({
          jsonrpc: "2.0",
          method: PIECE.answer,
          params: { id: params.id, ...outcome },
        }),
      );
  });
  for (const { name, width, page, messages } of pieces) {
    const frame = document.createElement("iframe");
    sizes.set(name, { w: width, h: 1 });
    frame.sandbox.value = "allow-scripts";
    frame.style.cssText = "position:absolute;border:0";
    frame.addEventListener("load", () => {
      const told = [
        { jsonrpc: "2.0", method: THEME, params: { theme, styles: { variables } } },
        ...messages,
      ];
      for (const message of told) frame.contentWindow?.postMessage(message, "*");
    });
    frame.srcdoc = page;
    frames.set(name, frame);
  }
  // Under the others, as on the Board.
  for (const { name } of pieces.toSorted((a, b) => Number(b.backdrop) - Number(a.backdrop)))
    document.body.append(frames.get(name)!);
  place();
}
Object.defineProperty(window, "runLook", { value: runLook });
