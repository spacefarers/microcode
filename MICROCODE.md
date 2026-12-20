# Microcode

Microcode is an unofficial fork of T3 Code; not affiliated with T3 Tools, Inc.

It is a private build of [T3 Code](https://github.com/pingdotgg/t3code) (MIT) with its own name and artwork, no telemetry, and a self-hosted relay. It is merged with upstream about once a month, so the fork keeps its changes small and easy to find.

## How it differs from T3 Code

- **No telemetry.** Upstream's product analytics, relay tracing and other diagnostics that would leave the machine are removed or turned off.
- **Self-hosted relay.** Remote access ("Microcode Connect", upstream's T3 Connect) goes through a relay you deploy yourself, configured through the root `.env`.
- **Own identity, so it runs beside T3 Code.** Every value a running app claims on the host differs from upstream's. All of them live in [`packages/shared/src/productIdentity.ts`](./packages/shared/src/productIdentity.ts):

  | What               | T3 Code                | Microcode                                                               |
  | ------------------ | ---------------------- | ----------------------------------------------------------------------- |
  | Name               | T3 Code / T3 Connect   | Microcode / Microcode Connect                                           |
  | CLI command        | `t3`                   | `microcode`                                                             |
  | State folder       | `~/.t3`                | `~/.microcode`                                                          |
  | Default port       | 3773                   | 3883                                                                    |
  | URL schemes        | `t3code`, `t3code-dev` | `microcode`, `microcode-dev`                                            |
  | App and bundle ids | `com.t3tools.t3code`   | `com.spacefarers.microcode`                                             |
  | Background service | `t3code.service`       | `microcode.service`                                                     |
  | Releases           | `pingdotgg/t3code`     | `spacefarers/microcode`, or a mirror set with `T3CODE_RELEASE_BASE_URL` |

- **Theme.** A Microcode theme.
- **Mobile side chats.** A gesture on a thread opens its side chat.

Internal identifiers stay upstream's on purpose so merges stay cheap: the `@t3tools/*` package scope, `T3CODE_*` environment variables, `t3code:*` storage keys, Effect tags, file names such as `t3.json` and the `T3Wordmark` component name.

## Branding

**Name.** Upstream names its product in about 1,200 source lines and about 5,000 translation lines. Microcode does not edit them. A build step renames "T3 Code" to "Microcode" and "T3 Connect" to "Microcode Connect" in string, template and JSX text literals, in the translation catalogs of every locale and in `index.html`. Code, identifiers, comments, URLs and module paths are left alone. The step lives in [`scripts/fork/brand`](./scripts/fork/brand) and is registered in the web, desktop and server Vite configs and the mobile Babel and Metro configs; each registration carries a `microcode:` comment.

- GT looks translations up by a hash of the English text. Source is rewritten after GT's compiler has hashed tagged templates, and each catalog entry that names the product is also stored under the hash of its rebranded English, which is what GT computes at runtime for plain `msg("...")` calls, in `vp dev` and in the desktop main process. Only messages with a GT context or length limit that are hashed at runtime fall back to English in other locales.
- Tests run without it, so upstream's tests keep asserting upstream's strings.
- Servers and desktop run from source in development (no bundling), so their own messages still say "T3 Code" there.
- To keep upstream's name in a string on purpose, write it with an escape: `"T3\u0020Code"`. The identity module is never rewritten because its attribution line names T3 Code.

**Logo.** The mark is a monospace "µ" followed by a block cursor: µ, as in micro, then the cursor waiting for code. Next to the "Code" label upstream's layouts already show, it reads µCode. Colors: ink `#1C1B19`, ivory `#F5F1E8`, terracotta `#D9774A`. Production icons are ink, development builds a dark terracotta brown with a faint grid, nightly builds a night blue with stars.

All artwork is drawn from [`scripts/fork/brand/mark.ts`](./scripts/fork/brand/mark.ts). After changing it, run:

```bash
node scripts/fork/brand/generate-assets.ts
```

That regenerates `assets/microcode/` (SVG mark, wordmark and lockups, and every icon size `scripts/lib/brand-assets.ts` points at), the web favicons and manifest icons in `apps/web/public`, and the mobile launcher, notification, widget, welcome and splash artwork. Upstream's `vp run icons:export` / `icons:check` need macOS Icon Composer and upstream's projects; do not use them in the fork. The Icon Composer projects in `assets/microcode/*/app-icon.icon` were written by hand and have not been opened in Icon Composer yet.

## Mobile

There is no App Store or Play listing. Build the app from source (`apps/mobile`) with your own Apple team or EAS project, then pair it with your Microcode server.

## Syncing with upstream

_To be written._ This section will describe the monthly merge: fetching a pinned upstream commit, merging it, resolving conflicts in fork-marked hunks (`grep -rn "microcode:"`), regenerating assets if upstream changed them, and the checks to run before pushing.
