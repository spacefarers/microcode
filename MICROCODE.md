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

The fork merges upstream about once a month. [FORK.md](./FORK.md) has the rules and the ledger of every file that differs from upstream.

```bash
fork/sync-upstream.sh --dry-run          # what the newest stable upstream tag would change
fork/sync-upstream.sh                    # merge it on michael/sync-upstream-YYYYMMDD
fork/sync-upstream.sh --ref main         # or merge upstream main instead of a tag
```

The script needs a clean working tree. It configures git for the fork (rerere, `zdiff3` conflicts, pushes to `upstream` disabled, upstream tags kept out of the fork's tags), merges with a real merge commit and resolves the routine conflicts itself: upstream workflows stay deleted, fork-replaced artwork keeps the fork's copy, and generated files are rebuilt. It exits `0` when merged, `2` when conflicts remain, and `3` when there is nothing new. After resolving conflicts, run it again to finish. Then:

1. Run `fork/update-ledger.sh` and replace any `TODO` reasons in FORK.md.
2. Run `fork/check-fork.sh` (workflows, ledger, phone-home references, `microcode:` markers).
3. Open a pull request and merge it with a **merge commit**. Squash or rebase makes the next sync conflict everywhere.

The **Fork sync upstream** workflow runs this on the 1st of each month and opens the pull request, or an issue listing the conflicts. Add a `FORK_SYNC_TOKEN` secret (fine-grained token with Contents, Pull requests, Issues and Workflows write) so it can push merges that touch workflow files and so its pull requests start CI.

## Releases & iPhone install (AltStore/SideStore)

Releases are built by GitHub Actions in the private `spacefarers/microcode` repository and mirrored to <https://app.microcode.yangm.tech/releases/>. Push a tag named after the upstream version it is based on:

```bash
git tag v0.1.17-microcode.1 && git push origin v0.1.17-microcode.1
```

**Fork release** then builds the `microcode` CLI archives (Linux x64 and arm64, macOS arm64) with `SHA256SUMS`, the Linux desktop AppImage and `.deb`, and the web app. It attaches them to a GitHub release, copies them to `/releases/v<version>/` and replaces the hosted web app. **Fork iOS** builds the iPhone app from the same tag. Both can also be started by hand from the Actions tab.

Because the repository is private, point installs and updates at the mirror:

```bash
export T3CODE_RELEASE_BASE_URL=https://app.microcode.yangm.tech/releases
```

Repository settings the workflows read (Settings, then Secrets and variables, then Actions). Each `T3CODE_*` value may be a variable or a secret. Clerk keys live only here and in local `.env.local` files, never in git.

| Name                                                                                            | Kind               | Used for                                                                                                    |
| ----------------------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------- |
| `T3CODE_RELAY_URL`                                                                              | variable or secret | Relay URL baked into builds; defaults to `https://relay.microcode.yangm.tech`                               |
| `T3CODE_CLERK_PUBLISHABLE_KEY`, `T3CODE_CLERK_JWT_TEMPLATE`, `T3CODE_CLERK_CLI_OAUTH_CLIENT_ID` | variable or secret | Microcode Connect sign-in in the iPhone app                                                                 |
| `MICROCODE_DEPLOY_HOST`, `MICROCODE_DEPLOY_USER`                                                | variable           | Lightsail host for the mirror; the user defaults to `ubuntu`                                                |
| `MICROCODE_DEPLOY_SSH_KEY`                                                                      | secret             | Private key for that user; without it the mirror step is skipped                                            |
| `MICROCODE_DEPLOY_KNOWN_HOSTS`                                                                  | variable           | Optional `known_hosts` lines for that host (`ssh-keyscan <host>`); without it the first key seen is trusted |
| `FORK_SYNC_TOKEN`                                                                               | secret             | Optional; see Syncing with upstream                                                                         |

### Installing on an iPhone

There is no paid Apple developer account, so the iOS build is an unsigned `.ipa` that [AltStore](https://altstore.io) or [SideStore](https://sidestore.io) signs with your free Apple ID (Personal Team) on install.

1. Install AltStore or SideStore on the iPhone and sign in with your Apple ID.
2. In its Sources tab, add `https://app.microcode.yangm.tech/releases/ios/altstore.json`, then install Microcode. You can also download the `.ipa` from the GitHub release and open it in AltStore or SideStore.
3. Free signing expires after 7 days. Keep the phone's AltStore or SideStore refresh running (AltServer or SideStore's own refresh) and refresh at least once a week, or the app stops opening until you do.

New builds appear in the source automatically, and AltStore or SideStore offers them as updates.
