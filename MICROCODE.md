# Microcode

Microcode is an unofficial fork of T3 Code; not affiliated with T3 Tools, Inc.

It is a private build of [T3 Code](https://github.com/pingdotgg/t3code) (MIT) with its own name and artwork, no telemetry, and a self-hosted relay. It is merged with upstream weekly, so the fork keeps its changes small and easy to find.

## Getting started

Microcode has two parts. The **server** runs on the machine that holds your code and coding agents. The **clients** (web app, desktop app, iPhone app) connect to it from anywhere. Agents keep running on the server while clients come and go.

### 1. Install the CLI on your server

On Linux (x64 or arm64) or an Apple Silicon Mac:

```bash
curl -fsSL https://app.microcode.yangm.tech/install.sh | sh
```

This puts the `microcode` command in `~/.local/bin` and keeps all data in `~/.microcode`, so it never touches a T3 Code install on the same machine. To install a specific release, name it: `curl -fsSL https://app.microcode.yangm.tech/install.sh | T3CODE_VERSION=0.1.17-microcode.1 sh`. There is no Windows build; use WSL.

Then sign in to at least one coding agent on the same machine, for example `claude auth login` or `codex login`.

### 2. Run `microcode up`

```bash
microcode up
```

It sets up remote access and installs the background service (`microcode.service` on Linux, a LaunchAgent on macOS), so the server keeps running after you log out. The server listens on port 3883; T3 Code's default is 3773. Run `microcode status` to see how devices can reach it.

### 3. Sign in to Microcode Connect

`microcode up` prints a sign-in link. Open it on any device and sign in. This links the server to your Microcode Connect account, which lives on your own relay at `https://relay.microcode.yangm.tech`, not on T3's service. To sign in later, or on another server, run `microcode connect`. Each account can link 3 servers by default.

### 4. Open the web app

Go to <https://app.microcode.yangm.tech> and sign in with the same account. Every server on the account shows up and connects by itself. The web app is only a remote control: agents run on the server, and code and prompts go straight from the server to your agent provider.

### 5. Desktop app (optional)

Each release includes an Apple Silicon macOS `.dmg` and a Linux x64 `.AppImage` and `.deb`. Download them from `https://app.microcode.yangm.tech/releases/desktop/` or from the GitHub release. On macOS, open the `.dmg` and drag Microcode to Applications; on Linux:

```bash
chmod +x Microcode-*.AppImage && ./Microcode-*.AppImage
```

The desktop app can also run a server of its own, bundles the `microcode` command, and updates itself from the release mirror. There is no Windows build; build from source or use WSL.

### 6. iPhone app (TestFlight)

Microcode is not in the App Store. It ships through TestFlight to testers added in App Store Connect.

1. Install [TestFlight](https://apps.apple.com/app/testflight/id899247664) on the iPhone.
2. Open the invite email from App Store Connect (or the TestFlight app, if you are on the team), then install Microcode.
3. Open Microcode and sign in to Microcode Connect. Your servers appear on their own.

There is no Android build.

### Side chats on iPhone

To ask a quick question without adding it to a thread, pull the conversation up past its last message. The phone taps and the label changes to **Release for side chat**; let go to open one. The side chat starts with the thread's context while the thread keeps working. Its header names the parent thread, and its menu takes you back. The gesture is off while the keyboard is open, and a side chat you leave empty is deleted. On web and desktop, send `/side <question>` instead.

### Updating

- **Server:** `microcode update` reads the release mirror and installs the newest release with no GitHub token needed (or name a specific version, `microcode update 0.1.17-microcode.1`). Pass `--github-token "$(gh auth token)"` only for preview builds or to query the private GitHub repository directly. The background service updates too, and the command asks before restarting (`--yes` skips the question).
- **Web app:** Each release replaces it; reload the page.
- **Desktop app:** Updates itself from the release mirror (`https://app.microcode.yangm.tech/releases/desktop/`), or download the latest `.dmg`, `.AppImage`, or `.deb` there.
- **iPhone:** TestFlight offers each release build.
- After a client update, Microcode shows a short **What's new** list taken from that release's commit names.

Releases are tagged `v<upstream version>-microcode.<n>`. The full user guide is in [`docs/user`](./docs/user/README.md).

## How it differs from T3 Code

- **No telemetry.** Upstream's product analytics, relay tracing and other diagnostics that would leave the machine are removed or turned off.
- **Self-hosted relay.** Remote access ("Microcode Connect", upstream's T3 Connect) goes through a relay you deploy yourself, configured through the root `.env`.
- **Own identity, so it runs beside T3 Code.** Every value a running app claims on the host differs from upstream's. All of them live in [`packages/shared/src/productIdentity.ts`](./packages/shared/src/productIdentity.ts):

  | What               | T3 Code                | Microcode                                                                    |
  | ------------------ | ---------------------- | ---------------------------------------------------------------------------- |
  | Name               | T3 Code / T3 Connect   | Microcode / Microcode Connect                                                |
  | CLI command        | `t3`                   | `microcode`                                                                  |
  | State folder       | `~/.t3`                | `~/.microcode`                                                               |
  | Default port       | 3773                   | 3883                                                                         |
  | URL schemes        | `t3code`, `t3code-dev` | `microcode`, `microcode-dev`                                                 |
  | App and bundle ids | `com.t3tools.t3code`   | `com.spacefarers.microcode`                                                  |
  | Background service | `t3code.service`       | `microcode.service`                                                          |
  | Releases           | `pingdotgg/t3code`     | `spacefarers/microcode`, downloaded from `app.microcode.yangm.tech/releases` |

- **Theme.** A Microcode theme.
- **Voice calls.** Talk to your agents from the web, desktop and iPhone apps ([details](./docs/user/voice-calls.md)).
- **Mobile side chats.** On iPhone, pull a thread up past its last message to start a side chat ([details](#side-chats-on-iphone)).
- **Archive, not settle.** Upstream's Settle is called Archive, and there is no separate thread archive: threads you no longer want are deleted. Thread archives left from before are archived the new way when the server starts. Internal names (`thread.settle`, `runOnSettle` and `stopOnSettle` in `t3.json`) stay upstream's.

Internal identifiers stay upstream's on purpose so merges stay cheap: the `@t3tools/*` package scope, `T3CODE_*` environment variables, `t3code:*` storage keys, Effect tags, file names such as `t3.json` and the `T3Wordmark` component name.

## Branding

**Name.** Upstream names its product in about 1,200 source lines and about 5,000 translation lines. Microcode does not edit them. A build step renames "T3 Code" to "Microcode", "T3 Connect" to "Microcode Connect" and a bare "T3" used as the product ("T3's browser", "the T3 server") to "Microcode" in string, template and JSX text literals, in the translation catalogs of every locale and in `index.html`. Code, identifiers, comments, URLs and module paths are left alone. The step lives in [`scripts/fork/brand`](./scripts/fork/brand) and is registered in the web, desktop and server Vite configs and the mobile Babel and Metro configs; each registration carries a `microcode:` comment. The web, desktop and server bundles also rename the CLI in command hints (`t3 pair` to `microcode pair`).

- GT looks translations up by a hash of the English text. Source is rewritten after GT's compiler has hashed tagged templates, and each catalog entry that names the product is also stored under the hash of its rebranded English, which is what GT computes at runtime for plain `msg("...")` calls, in `vp dev` and in the desktop main process. Only messages with a GT context or length limit that are hashed at runtime fall back to English in other locales.
- Tests run without it, so upstream's tests keep asserting upstream's strings.
- Servers and desktop run from source in development (no bundling), so their own messages still say "T3 Code" there.
- To keep upstream's name in a string on purpose, write it with an escape: `"T3\u0020Code"` (or `t3\u0020or` for a `t3` that is not the command). The identity module is never rewritten because its attribution line names T3 Code.

**Logo.** The mark is a monospace "µ" followed by a block cursor: µ, as in micro, then the cursor waiting for code. Next to the "Code" label upstream's layouts already show, it reads µCode. Colors: ink `#1C1B19`, ivory `#F5F1E8`, terracotta `#D9774A`. Production icons are ink, development builds a dark terracotta brown with a faint grid, nightly builds a night blue with stars.

All artwork is drawn from [`scripts/fork/brand/mark.ts`](./scripts/fork/brand/mark.ts). After changing it, run:

```bash
node scripts/fork/brand/generate-assets.ts
```

That regenerates `assets/microcode/` (SVG mark, wordmark and lockups, and every icon size `scripts/lib/brand-assets.ts` points at), the web favicons and manifest icons in `apps/web/public`, and the mobile launcher, notification, widget, welcome and splash artwork. Upstream's `vp run icons:export` / `icons:check` need macOS Icon Composer and upstream's projects; do not use them in the fork. The Icon Composer projects in `assets/microcode/*/app-icon.icon` were written by hand and have not been opened in Icon Composer yet.

## Mobile

There is no App Store or Play listing. Install the iPhone app from TestFlight (see [Getting started](#6-iphone-app-testflight)). Push notifications also need the APNs keys on your relay ([`infra/relay/deploy/README.md`](./infra/relay/deploy/README.md)). There is no Android build.

## Syncing with upstream

The fork merges upstream weekly, by a Microcode agent that wakes itself. [FORK.md](./FORK.md) has the rules and the ledger of every file that differs from upstream.

```bash
fork/sync-upstream.sh --dry-run          # what the newest stable upstream tag would change
fork/sync-upstream.sh                    # merge it on michael/sync-upstream-YYYYMMDD
fork/sync-upstream.sh --ref main         # or merge upstream main instead of a tag
```

The script needs a clean working tree. It configures git for the fork (rerere, `zdiff3` conflicts, pushes to `upstream` disabled, upstream tags kept out of the fork's tags), merges with a real merge commit and resolves the routine conflicts itself: upstream workflows stay deleted, fork-replaced artwork keeps the fork's copy, and generated files are rebuilt. It exits `0` when merged, `2` when conflicts remain, and `3` when there is nothing new. After resolving conflicts, run it again to finish. Then:

1. Run `fork/update-ledger.sh` and replace any `TODO` reasons in FORK.md.
2. Run `fork/check-fork.sh` (workflows, ledger, phone-home references, `microcode:` markers).
3. Open a pull request and merge it with a **merge commit**. Squash or rebase makes the next sync conflict everywhere.

The weekly sync is a Microcode agent that wakes itself each week, runs this script and lands the merge on `main`. The **Fork sync upstream** workflow can still run it by hand (Actions → Run workflow) and opens the pull request, or an issue listing the conflicts. Add a `FORK_SYNC_TOKEN` secret (fine-grained token with Contents, Pull requests, Issues and Workflows write) so it can push merges that touch workflow files and so its pull requests start CI.

## Releases & iPhone install

Every push to `main` in `spacefarers/microcode` starts two independent queues at the pushed commit. No manual tag is needed. Each queue runs one build at a time and accepts up to 100 pending runs.

- **Fork release** reserves the next `v<apps/server version>-microcode.<n>` tag and builds the CLI archives (Linux x64 and arm64, macOS arm64), desktop installers and hosted web app. It stages a GitHub release, updates the [mirror](https://app.microcode.yangm.tech/releases/) and hosted web app, then publishes the release.
- **Fork iOS** signs the iPhone app and uploads it to TestFlight when signing is configured. The upload is separate from Apple's processing and distribution to testers.

For a failed build, rerun failed jobs in Actions. A reserved tag stays with its commit. Once a newer release supersedes a build, fix forward on `main`. For manual recovery, dispatch **Fork release** on `main` with an unused higher version or **Fork iOS** for a fresh build number. Pushing a matching release tag on a main commit still triggers both workflows. The automatic tag uses GitHub's workflow token and does not trigger a second build.

Because the repository is private, installs and updates download from the mirror by default (`RELEASE_DEFAULT_BASE_URL` in `productIdentity.ts`). Set `T3CODE_RELEASE_BASE_URL` to use another mirror.

Repository settings the workflows read (Settings, then Secrets and variables, then Actions). Each `T3CODE_*` value may be a variable or a secret. Clerk keys live only here and in local `.env.local` files, never in git.

| Name                                                                                            | Kind               | Used for                                                                                                    |
| ----------------------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------- |
| `T3CODE_RELAY_URL`                                                                              | variable or secret | Relay URL baked into builds; defaults to `https://relay.microcode.yangm.tech`                               |
| `T3CODE_CLERK_PUBLISHABLE_KEY`, `T3CODE_CLERK_JWT_TEMPLATE`, `T3CODE_CLERK_CLI_OAUTH_CLIENT_ID` | variable or secret | Microcode Connect sign-in in the iPhone app                                                                 |
| `MICROCODE_DEPLOY_HOST`, `MICROCODE_DEPLOY_USER`                                                | variable           | Lightsail host for the mirror; the user defaults to `ubuntu`                                                |
| `MICROCODE_DEPLOY_SSH_KEY`                                                                      | secret             | Private key for that user; without it the mirror step is skipped                                            |
| `MICROCODE_DEPLOY_KNOWN_HOSTS`                                                                  | variable           | Optional `known_hosts` lines for that host (`ssh-keyscan <host>`); without it the first key seen is trusted |
| `IOS_DISTRIBUTION_P12`, `IOS_DISTRIBUTION_P12_PASSWORD`                                         | secret             | TestFlight signing certificate (see `fork-ios.yml`); without it the TestFlight job is skipped               |
| `CSC_LINK`, `CSC_KEY_PASSWORD`, `MACOS_PROVISIONING_PROFILE`                                    | secret             | macOS Developer ID signing certificate and provisioning profile (see `fork-release.yml`)                    |
| `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`                                         | secret             | App Store Connect API key for TestFlight profiles and uploads, and macOS notarization                       |
| `APPLE_TEAM_ID`                                                                                 | variable           | Apple team that signs the TestFlight build and the macOS app                                                |
| `FORK_SYNC_TOKEN`                                                                               | secret             | Optional; see Syncing with upstream                                                                         |

### Installing on an iPhone

See [Getting started](#6-iphone-app-testflight). With the TestFlight secrets set, **Fork iOS** uploads the full app to App Store Connect with build number `<run number>.<attempt>`; add testers to a TestFlight group there. The job signs with the newest active App Store provisioning profile of the app, widget and share extension bundle ids, fetched with the API key, so a renewed profile needs no secret change.
