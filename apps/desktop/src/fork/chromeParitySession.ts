// oxlint-disable effecttsgo/node-builtin-import -- Dialog helpers use node:crypto for one-time nonces.
import * as NodeCrypto from "node:crypto";
import * as DateTime from "effect/DateTime";
import type { AuthInfo, Certificate, Session, WebContents } from "electron";
import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  nativeTheme,
  session as electronSession,
  webContents as electronWebContents,
} from "electron";
import { msg } from "gt-i18n";

import { m } from "../i18n/messages.ts";
import { normalizePermissionOrigin, sitePermissionsStore } from "./chromeParityStore.ts";

export {
  chromeLowEntropyClientHints,
  chromeUserAgentOverrideParams,
  LOCAL_AUTHENTICATOR_PROXY_BYPASS_RULES,
  sitePermissionsStore,
} from "./chromeParityStore.ts";

const DIALOG_PARTITION = "microcode-browser-dialog-ephemeral";
const DIALOG_SCHEME = "microcode-dialog";

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

type DialogSubmissionResolver = (payload: unknown) => void;
const pendingDialogSubmissions = new Map<string, DialogSubmissionResolver>();
let dialogProtocolInstalled = false;

const ensureDialogSession = (): Session => {
  const dlgSession = electronSession.fromPartition(DIALOG_PARTITION);
  if (!dialogProtocolInstalled) {
    dialogProtocolInstalled = true;
    dlgSession.protocol.handle(DIALOG_SCHEME, async (request) => {
      const url = new URL(request.url);
      if (url.hostname === "submit" && request.method === "POST") {
        const token = url.searchParams.get("token");
        const resolver = token ? pendingDialogSubmissions.get(token) : undefined;
        if (resolver) {
          pendingDialogSubmissions.delete(token!);
          try {
            const payload = await request.json();
            resolver(payload);
          } catch {
            resolver(null);
          }
        }
        return new Response("ok", { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });
  }
  return dlgSession;
};

const dialogThemeCss = (): string => {
  const dark = nativeTheme.shouldUseDarkColors;
  return dark
    ? `:root{--bg:#191815;--card:#22201d;--fg:#f0ece3;--muted:#a09a8f;--border:rgba(255,255,255,.12);--input:#131210;--accent:#e07b4c;--accent-fg:#131210;}`
    : `:root{--bg:#f8f6f1;--card:#fffefa;--fg:#191815;--muted:#686359;--border:rgba(25,24,21,.14);--input:#ffffff;--accent:#b54d24;--accent-fg:#fffefa;}`;
};

const openModalHtmlDialog = <T>(options: {
  readonly parent: BrowserWindow | undefined;
  readonly platform: NodeJS.Platform;
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly bodyHtml: (submitUrl: string) => string;
  readonly parseResult: (payload: unknown) => T | null;
}): Promise<T | null> =>
  new Promise((resolve) => {
    const dlgSession = ensureDialogSession();
    const token = NodeCrypto.randomBytes(16).toString("hex");
    const submitUrl = `${DIALOG_SCHEME}://submit?token=${token}`;
    let settled = false;
    const finish = (value: T | null) => {
      if (settled) return;
      settled = true;
      pendingDialogSubmissions.delete(token);
      if (!win.isDestroyed()) win.close();
      resolve(value);
    };
    pendingDialogSubmissions.set(token, (payload) => {
      finish(options.parseResult(payload));
    });

    const win = new BrowserWindow({
      width: options.width,
      height: options.height,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      show: false,
      title: options.title,
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#191815" : "#f8f6f1",
      ...(options.parent && !options.parent.isDestroyed() && options.platform !== "win32"
        ? { parent: options.parent, modal: true }
        : { alwaysOnTop: true }),
      webPreferences: {
        session: dlgSession,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    win.setMenuBarVisibility(false);
    win.once("ready-to-show", () => {
      if (!win.isDestroyed()) win.show();
    });
    win.once("closed", () => finish(null));
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src ${DIALOG_SCHEME}:">
<style>
${dialogThemeCss()}
*{box-sizing:border-box}
body{margin:0;padding:18px 20px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:13px;color:var(--fg);background:var(--bg);user-select:none}
h1{margin:0 0 6px;font-size:14px;font-weight:600;line-height:1.35}
p.sub{margin:0 0 14px;font-size:12px;color:var(--muted);line-height:1.4;word-break:break-word;user-select:text}
label{display:block;font-size:11px;font-weight:500;color:var(--muted);margin:10px 0 4px}
input[type=text],input[type=password]{width:100%;height:32px;padding:0 10px;border-radius:8px;border:1px solid var(--border);background:var(--input);color:var(--fg);font-size:13px;outline:none}
input:focus{border-color:var(--accent)}
.actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
button{height:30px;padding:0 14px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:var(--fg);font-size:12px;font-weight:500;cursor:pointer}
button.primary{background:var(--accent);color:var(--accent-fg);border-color:transparent}
button:hover{filter:brightness(1.06)}
.sources{display:grid;grid-template-columns:1fr 1fr;gap:10px;max-height:280px;overflow-y:auto;padding:2px}
.source{display:flex;flex-direction:column;gap:6px;padding:8px;border-radius:10px;border:1px solid var(--border);background:var(--card);cursor:pointer;text-align:left}
.source.selected{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.source img{width:100%;height:96px;object-fit:contain;background:#000;border-radius:6px}
.source span{font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--fg)}
</style>
</head>
<body>
${options.bodyHtml(submitUrl)}
</body>
</html>`;
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(() => {
      finish(null);
    });
  });

const hostWindowFor = (contents: WebContents | null): BrowserWindow | undefined => {
  if (!contents || contents.isDestroyed()) return undefined;
  const owner = contents.hostWebContents ?? contents;
  if (owner.isDestroyed()) return undefined;
  return BrowserWindow.fromWebContents(owner) ?? undefined;
};

/** Opens a modal HTTP Basic/Digest/Proxy/NTLM sign-in prompt for a preview tab. */
const promptHttpAuth = (
  contents: WebContents | null,
  authInfo: AuthInfo,
  platform: NodeJS.Platform,
): Promise<{ readonly username: string; readonly password: string } | null> => {
  const host = authInfo.port ? `${authInfo.host}:${authInfo.port}` : authInfo.host;
  const subtitle = authInfo.isProxy
    ? m(
        msg`Proxy ${{ host }} requires a username and password.${{ realm: authInfo.realm ? ` (${authInfo.realm})` : "" }}`,
      )
    : m(
        msg`${{ host }} requires a username and password.${{ realm: authInfo.realm ? ` (${authInfo.realm})` : "" }}`,
      );
  return openModalHtmlDialog({
    parent: hostWindowFor(contents),
    platform,
    title: m(msg("Sign in")),
    width: 390,
    height: 256,
    bodyHtml: (submitUrl) => `
      <h1>${escapeHtml(m(msg("Sign in")))}</h1>
      <p class="sub">${escapeHtml(subtitle)}</p>
      <form id="f">
        <label for="u">${escapeHtml(m(msg("Username")))}</label>
        <input id="u" type="text" autocomplete="username" autofocus />
        <label for="p">${escapeHtml(m(msg("Password")))}</label>
        <input id="p" type="password" autocomplete="current-password" />
        <div class="actions">
          <button type="button" id="cancel">${escapeHtml(m(msg("Cancel")))}</button>
          <button type="submit" class="primary">${escapeHtml(m(msg("Sign in")))}</button>
        </div>
      </form>
      <script>
        const send = (payload) => fetch(${JSON.stringify(submitUrl)}, { method: "POST", body: JSON.stringify(payload) });
        document.getElementById("cancel").onclick = () => send(null);
        document.getElementById("f").onsubmit = (e) => {
          e.preventDefault();
          send({ username: document.getElementById("u").value, password: document.getElementById("p").value });
        };
        window.addEventListener("keydown", (e) => { if (e.key === "Escape") send(null); });
      </script>`,
    parseResult: (payload) => {
      if (
        typeof payload === "object" &&
        payload !== null &&
        "username" in payload &&
        "password" in payload &&
        typeof payload.username === "string" &&
        typeof payload.password === "string"
      ) {
        return { username: payload.username, password: payload.password };
      }
      return null;
    },
  });
};

/** Opens a modal `window.prompt(message, defaultValue)` dialog for a preview tab. */
export const promptWindowInput = (
  contents: WebContents | null,
  origin: string,
  message: string,
  defaultValue: string,
  platform: NodeJS.Platform,
): Promise<string | null> =>
  openModalHtmlDialog({
    parent: hostWindowFor(contents),
    platform,
    title: origin,
    width: 400,
    height: 196,
    bodyHtml: (submitUrl) => `
      <h1>${escapeHtml(origin)}</h1>
      <p class="sub">${escapeHtml(message.slice(0, 600))}</p>
      <form id="f">
        <input id="v" type="text" value="${escapeHtml(defaultValue.slice(0, 2000))}" autofocus />
        <div class="actions">
          <button type="button" id="cancel">${escapeHtml(m(msg("Cancel")))}</button>
          <button type="submit" class="primary">${escapeHtml(m(msg("OK")))}</button>
        </div>
      </form>
      <script>
        const input = document.getElementById("v");
        input.select();
        const send = (payload) => fetch(${JSON.stringify(submitUrl)}, { method: "POST", body: JSON.stringify(payload) });
        document.getElementById("cancel").onclick = () => send(null);
        document.getElementById("f").onsubmit = (e) => { e.preventDefault(); send({ value: input.value }); };
        window.addEventListener("keydown", (e) => { if (e.key === "Escape") send(null); });
      </script>`,
    parseResult: (payload) =>
      typeof payload === "object" &&
      payload !== null &&
      "value" in payload &&
      typeof payload.value === "string"
        ? payload.value
        : null,
  });

/** Opens a native screen/window picker for `navigator.mediaDevices.getDisplayMedia`. */
const pickDisplayCaptureSource = async (
  contents: WebContents | null,
  origin: string,
  platform: NodeJS.Platform,
): Promise<Electron.DesktopCapturerSource | null> => {
  const sources = await desktopCapturer
    .getSources({
      types: ["screen", "window"],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: false,
    })
    .catch(() => [] as Electron.DesktopCapturerSource[]);
  if (sources.length === 0) return null;
  const items = sources.map((source) => ({
    id: source.id,
    name: source.name || source.id,
    thumb: source.thumbnail.toDataURL(),
  }));
  const chosenId = await openModalHtmlDialog({
    parent: hostWindowFor(contents),
    platform,
    title: m(msg("Share your screen")),
    width: 520,
    height: 410,
    bodyHtml: (submitUrl) => `
      <h1>${escapeHtml(m(msg`Choose what to share with ${{ origin }}`))}</h1>
      <p class="sub">${escapeHtml(m(msg("Select a screen or window to share with this page.")))}</p>
      <div class="sources" id="list">
        ${items
          .map(
            (item, idx) => `
          <button type="button" class="source${idx === 0 ? " selected" : ""}" data-id="${escapeHtml(item.id)}">
            <img src="${item.thumb}" alt="" />
            <span>${escapeHtml(item.name)}</span>
          </button>`,
          )
          .join("")}
      </div>
      <div class="actions">
        <button type="button" id="cancel">${escapeHtml(m(msg("Cancel")))}</button>
        <button type="button" id="share" class="primary">${escapeHtml(m(msg("Share")))}</button>
      </div>
      <script>
        let selected = ${JSON.stringify(items[0]?.id ?? "")};
        const buttons = [...document.querySelectorAll(".source")];
        const send = (payload) => fetch(${JSON.stringify(submitUrl)}, { method: "POST", body: JSON.stringify(payload) });
        for (const btn of buttons) {
          btn.onclick = () => {
            selected = btn.dataset.id;
            for (const b of buttons) b.classList.toggle("selected", b === btn);
          };
          btn.ondblclick = () => send({ id: btn.dataset.id });
        }
        document.getElementById("cancel").onclick = () => send(null);
        document.getElementById("share").onclick = () => send({ id: selected });
        window.addEventListener("keydown", (e) => { if (e.key === "Escape") send(null); if (e.key === "Enter") send({ id: selected }); });
      </script>`,
    parseResult: (payload) =>
      typeof payload === "object" &&
      payload !== null &&
      "id" in payload &&
      typeof payload.id === "string"
        ? payload.id
        : null,
  });
  return chosenId ? (sources.find((s) => s.id === chosenId) ?? null) : null;
};

const formatCertExpiry = (seconds: number): string => {
  try {
    return DateTime.formatIsoDateUtc(DateTime.makeUnsafe(seconds * 1000));
  } catch {
    return "";
  }
};

const formatCertLabel = (cert: Certificate): string => {
  const subject = (cert.subjectName || cert.issuerName || "Certificate")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  const issuer = (cert.issuerName || "").replace(/\s+/g, " ").trim().slice(0, 40);
  const exp = formatCertExpiry(cert.validExpiry);
  return issuer && issuer !== subject
    ? `${subject} (${issuer}, exp ${exp})`
    : `${subject} (exp ${exp})`;
};

let authAndCertHandlersInstalled = false;
const previewSessions = new WeakSet<Session>();

export const registerPreviewSession = (browserSession: Session): void => {
  previewSessions.add(browserSession);
};

const isRegisteredPreviewSession = (browserSession: Session | undefined): boolean =>
  browserSession !== undefined && previewSessions.has(browserSession);

/** Installs app-level HTTP auth (`login`) and mTLS (`select-client-certificate`) handlers. */
export const installChromeParityAppHandlers = (platform: NodeJS.Platform): void => {
  if (authAndCertHandlersInstalled || typeof app?.on !== "function") return;
  authAndCertHandlersInstalled = true;

  let authPromptOpen = false;
  app.on("login", (event, contents, _details, authInfo, callback) => {
    if (!contents || contents.isDestroyed() || !isRegisteredPreviewSession(contents.session)) {
      return;
    }
    event.preventDefault();
    if (authPromptOpen) {
      callback();
      return;
    }
    authPromptOpen = true;
    void promptHttpAuth(contents, authInfo, platform)
      .then((creds) => {
        if (creds) callback(creds.username, creds.password);
        else callback();
      })
      .catch(() => callback())
      .finally(() => {
        authPromptOpen = false;
      });
  });

  let certPromptOpen = false;
  app.on("select-client-certificate", (event, contents, url, certificateList, callback) => {
    if (!contents || contents.isDestroyed() || !isRegisteredPreviewSession(contents.session)) {
      return;
    }
    event.preventDefault();
    if (certificateList.length === 0) {
      callback();
      return;
    }
    const origin = normalizePermissionOrigin(url);
    if (origin !== null) {
      const remembered = sitePermissionsStore.getClientCertificate(contents.session, origin);
      if (remembered) {
        const match = certificateList.find((cert) => cert.fingerprint === remembered);
        if (match) {
          callback(match);
          return;
        }
      }
    }
    if (certPromptOpen) {
      callback();
      return;
    }
    certPromptOpen = true;
    const host = origin ? new URL(origin).host : url;
    const parent = hostWindowFor(contents);
    const options: Electron.MessageBoxOptions = {
      type: "question",
      message: m(msg`Select a certificate for ${{ host }}`),
      detail: m(msg("This site requested a client certificate (mTLS / device trust).")),
      buttons: [...certificateList.map(formatCertLabel), m(msg("Cancel"))],
      defaultId: 0,
      cancelId: certificateList.length,
      ...(origin
        ? { checkboxLabel: m(msg("Remember my choice for this site")), checkboxChecked: true }
        : {}),
      noLink: true,
    };
    const show =
      parent && platform !== "win32"
        ? dialog.showMessageBox(parent, options)
        : dialog.showMessageBox(options);
    void show
      .then(({ response, checkboxChecked }) => {
        const selected = certificateList[response];
        if (selected && origin && checkboxChecked) {
          sitePermissionsStore.setClientCertificate(contents.session, origin, selected.fingerprint);
        }
        callback(selected);
      })
      .catch(() => callback())
      .finally(() => {
        certPromptOpen = false;
      });
  });
};

const displayMediaSessions = new WeakSet<Session>();

/** Installs `getDisplayMedia` screen-sharing support on preview sessions. */
export const installPreviewDisplayMediaHandler = (
  browserSession: Session,
  platform: NodeJS.Platform,
): void => {
  if (displayMediaSessions.has(browserSession)) return;
  displayMediaSessions.add(browserSession);
  if (typeof browserSession.setDisplayMediaRequestHandler !== "function") return;
  browserSession.setDisplayMediaRequestHandler((request, callback) => {
    const frame = request.frame;
    const contents =
      frame && typeof electronWebContents?.fromFrame === "function"
        ? (electronWebContents.fromFrame(frame) ?? null)
        : null;
    const origin =
      normalizePermissionOrigin(frame?.url ?? request.securityOrigin) ??
      request.securityOrigin ??
      "This site";
    void pickDisplayCaptureSource(contents, origin, platform)
      .then((source) => {
        if (!source) {
          callback({});
          return;
        }
        callback({ video: source });
      })
      .catch(() => callback({}));
  });
};
