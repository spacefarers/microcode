# Fork rules

This repository is Microcode, a private fork of [T3 Code](https://github.com/pingdotgg/t3code) that merges upstream about once a month. These rules apply on top of AGENTS.md. Product-facing docs are in [MICROCODE.md](./MICROCODE.md).

## Rules

- **Identity.** Import product names, ids, ports, schemes, state folders and the release repository from `packages/shared/src/productIdentity.ts`. Never write them out again.
- **New files first.** Put fork behavior in new files: `fork/`, `scripts/fork/`, `apps/*/src/fork/`, or new theme and brand modules.
- **Small marked hunks.** When an upstream file must change, change the fewest lines at a chokepoint and mark them with a `microcode:` comment (`// microcode: why`, or a trailing `// microcode`). Do not reformat, rename or move upstream code.
- **Do not edit by hand:** translation catalogs (`apps/*/src/i18n/translations/*.json`), `.repos/`, and the generated files in `fork/generated.txt`. Change their sources and regenerate. Prefer a registry or hook over editing hot files such as `ChatView.tsx`, `Sidebar.tsx` or `index.css`.
- **Deletions.** Delete upstream files only when they are automation that would run (`.github/workflows`). Leave inert upstream files alone: `.macroscope/`, `.coderabbit.config.ts`, issue templates and `packaging/aur`.
- **Dependencies.** Avoid new dependencies and workspace packages; each one churns `pnpm-lock.yaml` on every sync.
- **Workflows.** Only `.github/workflows/fork-*.yml`, on GitHub-hosted runners.
- **Ledger.** Every file that differs from upstream has a row below. After a change, run `fork/update-ledger.sh`, replace each `TODO` with a one-line reason, and run `fork/check-fork.sh`.
- **Syncing.** Use `fork/sync-upstream.sh`. Merge sync PRs with a merge commit, never squash or rebase, or the next sync conflicts everywhere.
- **Coexistence.** Never touch an installed T3 Code: `~/.t3`, `t3code.service`, `~/.local/bin/t3`.

## Fork tooling

| File                              | Purpose                                                                     |
| --------------------------------- | --------------------------------------------------------------------------- |
| `fork/sync-upstream.sh`           | Merges an upstream release (default: latest stable tag) on a sync branch    |
| `fork/check-fork.sh`              | Workflows, ledger, phone-home and marker checks; no installed deps needed   |
| `fork/update-ledger.sh`           | Regenerates the ledger tables below from the diff against upstream          |
| `fork/ours-paths.txt`             | Fork-replaced files whose fork copy wins a merge                            |
| `fork/generated.txt`              | Generated files and the command that rebuilds each after a merge            |
| `fork/phone-home-baseline.txt`    | Reviewed phone-home references in source; anything new fails the check      |
| `fork/deploy.env`                 | Public hosts and server paths used by the release workflows                 |
| `scripts/fork/altstore-source.ts` | Writes the AltStore / SideStore source JSON for an iOS build                |
| `fork/publish.sh`                 | Copies release files or the web build to the Lightsail host over ssh        |
| `fork/ci-env.sh`                  | Exports the public hosts and product identity into a workflow's environment |
| `fork/lib.sh`                     | Shared helpers sourced by the scripts above                                 |

## Ledger

Paths are globs (`*` stays in one folder, `**` crosses folders). Change: A added, M modified, D deleted.

<!-- ledger:start -->

### Fork tooling and CI

| Path                              | Change | Reason                                                                                           |
| --------------------------------- | ------ | ------------------------------------------------------------------------------------------------ |
| `FORK.md`                         | A      | Fork rules and this ledger; CLAUDE.md imports it                                                 |
| `MICROCODE.md`                    | A      | What Microcode changes, how it syncs, releases and installs                                      |
| `README.md`                       | M      | Describes the fork and links upstream's README                                                   |
| `CLAUDE.md`                       | M      | Adds `@FORK.md` so agents load the fork rules                                                    |
| `fork/**`                         | A      | Fork maintenance: sync, checks, ledger, release and deploy helpers                               |
| `.github/workflows/fork-*.yml`    | A      | Fork CI, monthly upstream sync, release and unsigned iOS builds                                  |
| `.github/workflows/*.yml`         | D      | Upstream automation: needs upstream secrets and Blacksmith runners, and its crons would run here |
| `knip.jsonc`                      | M      | Fork scripts that run by path are entry points                                                   |
| `package.json`                    | M      | `fork:*` scripts                                                                                 |
| `pnpm-lock.yaml`                  | M      | Fork dependencies (JetBrains Mono font, relay's undici); regenerated on sync                     |
| `scripts/fork/altstore-source.ts` | A      | Writes the AltStore / SideStore source JSON for iOS builds                                       |

### Identity and coexistence

| Path                                                                                             | Change | Reason                                                                                        |
| ------------------------------------------------------------------------------------------------ | ------ | --------------------------------------------------------------------------------------------- |
| `packages/shared/src/productIdentity.ts`                                                         | A      | Single source of names, ids, port, schemes, state folder and release repository               |
| `packages/shared/src/productIdentity.test.ts`                                                    | A      | Every identity value differs from T3 Code's                                                   |
| `packages/shared/package.json`                                                                   | M      | Exports `./productIdentity`                                                                   |
| `packages/shared/src/cliRelease.ts`                                                              | M      | CLI releases from the fork's repository or mirror, never upstream's                           |
| `packages/shared/src/{connectAuth,remote,promptLinks,codexAuthHandoff,providerAuthReturnUrl}.ts` | M      | Fork URL schemes and no upstream hosted app                                                   |
| `packages/shared/src/managedPolicyFile.ts`                                                       | M      | Managed policy keyed by the fork's bundle id                                                  |
| `packages/ssh/src/{tunnel,launcherTestHarness}.ts`                                               | M      | Remote hosts use `~/.microcode` and `microcode`, so a remote T3 Code is untouched             |
| `apps/server/package.json`                                                                       | M      | Adds the `microcode` bin; keeps `t3`, which invocation.ts reads                               |
| `apps/server/src/{config,os-jank,httpCors,serviceLauncher}.ts`                                   | M      | Port 3883, `~/.microcode`, fork desktop origins and service name                              |
| `apps/server/src/{binCli,cliVersion}.ts`                                                         | M      | The CLI is `microcode`; its feedback command records locally                                  |
| `apps/server/src/cliCompileCache.ts`                                                             | M      | CLI compile cache under the fork's cache folder, never T3 Code's                              |
| `apps/server/src/cli/{browser,install,invocation,uninstall,update}.ts`                           | M      | CLI name, shims, state folder and install source from productIdentity                         |
| `apps/server/src/cloud/{bootService,serviceLauncherClient}.ts`                                   | M      | Fork service names and CLI shims                                                              |
| `apps/server/src/cloud/{pinnedRuntime,publicConfig}.ts`                                          | M      | Fork CLI name; no upstream hosted app                                                         |
| `apps/server/src/device/{SshDeviceHost,sshDeviceScript}.ts`                                      | M      | Remote device files under `~/.microcode`                                                      |
| `apps/server/src/policy/policyTemplates.ts`                                                      | M      | Managed preferences path for the fork's bundle id                                             |
| `apps/desktop/package.json`                                                                      | M      | Product name Microcode                                                                        |
| `apps/desktop/resources/installer.nsh`                                                           | M      | NSIS process names (cannot import productIdentity)                                            |
| `apps/desktop/scripts/electron-launcher.mjs`                                                     | M      | Dev launcher name, bundle id and schemes                                                      |
| `apps/desktop/src/app/{DesktopApp,DesktopEnvironment,DesktopStatePaths}.ts`                      | M      | Desktop port, app id and state folder                                                         |
| `apps/desktop/src/app/{DesktopCliCommand,DesktopCliShim}.ts`                                     | M      | The `microcode` launcher, never T3 Code's `t3`                                                |
| `apps/desktop/src/app/{DesktopUserData,DesktopLegacyLocalStorage}.ts`                            | M      | Own profile folders; never adopts T3 Code's profile                                           |
| `apps/desktop/src/app/{DesktopEarlyElectronStartup,DesktopStartupRecovery}.ts`                   | M      | Window class and releases link                                                                |
| `apps/desktop/src/{compileCache,electron/ElectronProtocol}.ts`                                   | M      | Fork cache folder and schemes                                                                 |
| `apps/desktop/src/updates/DesktopUpdates.ts`                                                     | M      | The fork's release feed is the official one                                                   |
| `apps/desktop/src/window/DesktopFrontendPages.ts`                                                | M      | Fork docs and notice instead of t3.codes                                                      |
| `apps/desktop/src/snapShot/*.ts`                                                                 | M      | Capture helper folders and desktop entry ids under the fork's names                           |
| `scripts/build-desktop-artifact.ts`                                                              | M      | Packaged app id, names, artifacts and protocols from productIdentity                          |
| `scripts/npm-launcher/t3.mjs`                                                                    | M      | Standalone launcher uses `~/.microcode` and the fork's releases                               |
| `scripts/dev-runner.ts`                                                                          | M      | Dev ports offset from T3 Code's; live home `~/.microcode`                                     |
| `apps/mobile/fork.identity.ts`                                                                   | A      | Mobile names, bundle ids, schemes and env-driven Apple, Expo and Clerk settings               |
| `apps/mobile/app.config.ts`                                                                      | M      | Applies fork.identity.ts; Observe off; OTA only from the fork's EAS project; icon backgrounds |
| `apps/mobile/eas.json`                                                                           | M      | Drops upstream's App Store Connect app id                                                     |
| `apps/mobile/src/{App.tsx,features/connection/pairing.ts}`                                       | M      | Deep links use the fork's schemes                                                             |
| `apps/mobile/src/widgets/{AgentActivity,AgentActivityWidget}.tsx`                                | M      | Widget links use the fork's scheme                                                            |
| `apps/mobile-nitro/src/{cloud/config,state/cloud}.ts`                                            | M      | Nitro trial: no T3 relay or Clerk instance                                                    |
| `apps/mobile-nitro/src/{features/settings/pairing,navigation/appLinks}.ts`                       | M      | Nitro trial: fork schemes and hosted origin                                                   |
| `apps/web/src/components/desktopUpdate.logic.ts`                                                 | M      | Release repository from productIdentity                                                       |
| `apps/web/public/.well-known/*.json`                                                             | M      | Drops T3's Apple team ids and Android signing fingerprints                                    |
| `apps/web/src/legalLinks.ts`                                                                     | M      | Links the fork's privacy statement                                                            |
| `apps/desktop/src/wsl/DesktopWslEnvironment.ts`                                                  | M      | WSL runtime lives under ~/.microcode, never ~/.t3                                             |
| `apps/desktop/src/wsl/wslCliCommand.ts`                                                          | M      | WSL runtime lives under ~/.microcode, never ~/.t3                                             |
| `apps/server/src/cloud/servicePreflight.ts`                                                      | M      | Install hint points at the fork releases and `microcode` command                              |
| `apps/server/src/project/AgentSessionScanner.ts`                                                 | M      | Also recognizes worktrees under ~/.microcode                                                  |
| `apps/server/src/project/ManagedProjectFolders.ts`                                               | M      | Generated README links the fork, not t3.codes                                                 |
| `apps/server/src/startupAccess.ts`                                                               | M      | Pairing hint uses the `microcode` command                                                     |
| `apps/server/src/workflows/Workflows.ts`                                                         | M      | Settings hint names ~/.microcode                                                              |

### Telemetry and phone-home

| Path                                                                                   | Change | Reason                                                                               |
| -------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------ |
| `apps/server/src/fork/{phoneHomeDenylist,egressGuard,egressGuard.test}.ts`             | A      | One denylist of upstream endpoints, enforced at runtime by the server's egress guard |
| `apps/server/src/binMain.ts`                                                           | M      | Installs the egress guard                                                            |
| `apps/server/src/telemetry/AnalyticsDisabled.ts`                                       | A      | No-op analytics layer                                                                |
| `apps/server/src/server.ts`                                                            | M      | Provides AnalyticsDisabled instead of PostHog analytics                              |
| `apps/server/src/telemetry/AnalyticsService.ts`                                        | M      | No built-in ingest key or host                                                       |
| `apps/server/src/cloud/npmRelease.ts`                                                  | M      | Never asks npm about upstream's `t3` package                                         |
| `packages/shared/src/relayTracing.ts`                                                  | M      | Relay client traces are never exported                                               |
| `packages/shared/src/favicon.ts`                                                       | M      | No Google favicon lookups for linked hosts                                           |
| `packages/contracts/src/settings.ts`                                                   | M      | Agent feedback off by default; it has no destination                                 |
| `apps/server/src/cli/feedback.ts`                                                      | M      | Feedback reports stay local; no upstream team to send them to                        |
| `apps/server/src/mcp/{OrchestratorMcpService,toolkits/feedback/tools}.ts`              | M      | Feedback tool records locally and names no recipient                                 |
| `apps/server/src/orchestration-v2/Orchestrator.ts`                                     | M      | Feedback reports stay local                                                          |
| `packages/client-runtime/src/{feedbackRequest,work-log/threadFeed}.ts`                 | M      | Feedback cards read as saved locally                                                 |
| `packages/provider-core/src/server/runtimeInstructions.ts`                             | M      | Agent instructions: feedback is saved locally, never sent                            |
| `apps/web/src/components/chat/FeedbackRequestCard.tsx`                                 | M      | Feedback card asks to save, not send                                                 |
| `apps/mobile/src/features/threads/FeedbackRequestCard.tsx`                             | M      | Feedback card asks to save, not send                                                 |
| `apps/mobile-nitro/src/features/thread/AgentRequestCards.tsx`                          | M      | Feedback card asks to save, not send                                                 |
| `apps/web/src/components/clerk/{BrowserManagedAuthShell,ElectronManagedAuthShell}.tsx` | M      | Clerk SDK telemetry off                                                              |
| `apps/mobile/src/features/cloud/CloudAuthProvider.tsx`                                 | M      | Clerk SDK telemetry off                                                              |
| `apps/mobile/src/features/observability/{observe.ts,ConnectionTracesSwitch.tsx}`       | M      | Crash reports and connection traces never sent; switches hidden                      |
| `apps/web/src/components/onboarding/WelcomePage.tsx`                                   | M      | No telemetry notice                                                                  |
| `apps/web/src/components/settings/SettingsPanels.tsx`                                  | M      | States that no usage data is collected; Microcode default theme                      |
| `scripts/fork/check-no-phone-home.ts`                                                  | A      | Fails builds whose output names a denylisted endpoint                                |
| `docs/user/{telemetry,faq}.md`                                                         | M      | Fork privacy statement and self-hosted relay                                         |
| `docs/internals/08_product-analytics.md`                                               | M      | Fork note above upstream's analytics docs                                            |

### Brand

| Path                                                                                               | Change | Reason                                                                 |
| -------------------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------- |
| `scripts/fork/brand/**`                                                                            | A      | Build-time "T3 Code" to "Microcode" rename and the µ artwork generator |
| `assets/microcode/**`                                                                              | A      | Generated µ mark, wordmarks and app icons                              |
| `assets/README.md`                                                                                 | M      | Fork asset pipeline note                                               |
| `scripts/lib/brand-assets.ts`                                                                      | M      | Points brand asset paths at assets/microcode                           |
| `apps/{web,server,desktop}/vite.config.ts`                                                         | M      | Registers the rebrand plugin                                           |
| `apps/mobile/{babel,metro}.config.js`                                                              | M      | Registers the rebrand Babel plugin and catalog transformer             |
| `apps/web/src/branding.ts`                                                                         | M      | Product name from productIdentity                                      |
| `apps/{web,mobile}/src/components/T3Wordmark.tsx`                                                  | M      | Draws the µ glyph                                                      |
| `apps/web/src/components/{T3AppIcon,sidebar/SidebarChrome}.tsx`                                    | M      | Microcode icon and wordmark label                                      |
| `apps/mobile/src/components/brandAssets.ts`                                                        | M      | Microcode icons                                                        |
| `apps/desktop/src/app/DesktopAssets.ts`                                                            | M      | Microcode icons in the source tree                                     |
| `apps/web/public/{*.png,*.ico,manifest.webmanifest}`                                               | M      | Generated Microcode web icons and manifest                             |
| `apps/mobile/assets/**`                                                                            | M      | Generated Microcode launcher, splash, widget and welcome artwork       |
| `apps/mobile/src/features/threads/{LinkRequestCard,McpAppWebView}.tsx`                             | M      | Product and relay names from productIdentity                           |
| `apps/mobile/src/features/threads/{ThreadComposer,ThreadNavigationSidebar,ThreadQueueControl}.tsx` | M      | Product name from productIdentity                                      |
| `apps/mobile/src/state/use-thread-composer-state.ts`                                               | M      | Product name in side chat copy                                         |
| `t3.json`                                                                                          | M      | Worktree icon uses the Microcode dev artwork                           |

### Theme

| Path                                                                                          | Change | Reason                                              |
| --------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------- |
| `packages/shared/src/themes/microcode.ts`                                                     | A      | The Microcode theme (palette, fonts, radius)        |
| `packages/shared/src/{themePalettes,mobileTheme}.ts`                                          | M      | Registers the Microcode theme as the default        |
| `apps/web/src/microcodeFonts.ts`                                                              | A      | Loads JetBrains Mono for the theme                  |
| `apps/web/src/main.tsx`                                                                       | M      | Imports microcodeFonts                              |
| `apps/web/package.json`                                                                       | M      | JetBrains Mono font dependency                      |
| `apps/web/src/{appearanceFonts,hooks/useTheme}.ts`                                            | M      | Microcode default theme and its fonts               |
| `apps/web/src/components/settings/{ThemeSettings,ThemePreviewCircles,TypographySettings}.tsx` | M      | Settings show the Microcode default theme and fonts |
| `apps/web/index.html`                                                                         | M      | Boot palette for the Microcode canvas               |
| `apps/desktop/src/window/DesktopWindow.ts`                                                    | M      | Pre-paints the window with the theme canvas         |
| `apps/mobile-nitro/src/state/preferences.logic.ts`                                            | M      | Microcode default theme                             |
| `apps/mobile/generated-uniwind-*`                                                             | M      | Generated from the theme registry (vp run generate) |
| `packages/terminal-ghostty/src/surface.ts`                                                    | M      | Terminal uses JetBrains Mono first                  |

### Mobile side chats

| Path                                                                                                       | Change | Reason                                                            |
| ---------------------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------- |
| `apps/mobile/src/features/threads/{SideChatPullIndicator.tsx,sideChatPull*.ts}`                            | A      | Pull past the end of a thread to start a side chat                |
| `apps/mobile/src/features/threads/{useDiscardUnusedSideChat,useSideChatActions,useSideChatPullGesture}.ts` | A      | Side chat actions, gesture state and cleanup of unused empty ones |
| `apps/mobile/src/features/threads/Thread{DetailScreen,Feed,Header,RouteScreen}.tsx`                        | M      | Wires the pull gesture, side chat menu items and parent link      |
| `apps/mobile/src/features/threads/useStartSideChat.ts`                                                     | M      | Empty side chats take the parent's draft model                    |

### Self-hosted relay

| Path                                             | Change | Reason                                                                             |
| ------------------------------------------------ | ------ | ---------------------------------------------------------------------------------- |
| `infra/relay/{.gitignore,deploy/**,src/node/**}` | A      | Runs the relay as a Node service on one VM (Postgres, Caddy) instead of Cloudflare |
| `infra/relay/package.json`                       | M      | Node build and start scripts; undici                                               |

### Tests

| Path                 | Change | Reason                                                      |
| -------------------- | ------ | ----------------------------------------------------------- |
| `**/*.test.{ts,tsx}` | M      | Upstream tests updated for the fork's identity and defaults |

<!-- ledger:end -->
