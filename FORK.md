# Fork rules

This repository is Microcode, a private fork of [T3 Code](https://github.com/pingdotgg/t3code) that merges upstream weekly (a Microcode agent that wakes itself runs the sync). These rules apply on top of AGENTS.md. Product-facing docs are in [MICROCODE.md](./MICROCODE.md).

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
- **Mobile (Nitro trial).** `apps/mobile` is the only iOS client Microcode builds and ships (`fork-ios.yml`); `apps/mobile-nitro` is frozen for Microcode feature work (overriding `AGENTS.md`'s rule to update both mobile clients). Leave existing Nitro files alone — do not delete or revert them — and touch `apps/mobile-nitro` only when required to keep `vp run check`, `vp run knip:check`, `vp run i18n:check`, or `fork/check-fork.sh` passing.
- **Coexistence.** Never touch an installed T3 Code: `~/.t3`, `t3code.service`, `~/.local/bin/t3`.

## Fork tooling

| File                                      | Purpose                                                                     |
| ----------------------------------------- | --------------------------------------------------------------------------- |
| `fork/sync-upstream.sh`                   | Merges an upstream release (default: latest stable tag) on a sync branch    |
| `fork/check-fork.sh`                      | Workflows, ledger, phone-home and marker checks; no installed deps needed   |
| `fork/update-ledger.sh`                   | Regenerates the ledger tables below from the diff against upstream          |
| `fork/ours-paths.txt`                     | Fork-replaced files whose fork copy wins a merge                            |
| `fork/generated.txt`                      | Generated files and the command that rebuilds each after a merge            |
| `fork/phone-home-baseline.txt`            | Reviewed phone-home references in source; anything new fails the check      |
| `fork/deploy.env`                         | Public hosts and server paths used by the release workflows                 |
| `scripts/fork/check-bundle-requires.ts`   | Fails a build whose shipped JS loads a workspace package                    |
| `fork/publish.sh`                         | Copies release files or the web build to the Lightsail host over ssh        |
| `fork/ci-env.sh`                          | Exports the public hosts and product identity into a workflow's environment |
| `fork/lib.sh`                             | Shared helpers sourced by the scripts above                                 |
| `fork/release-feeds.sh`                   | Writes the update feeds at the release mirror root                          |
| `fork/deploy-ssh.sh`                      | Sets up the ssh alias workflows use to reach the Lightsail host             |
| `.github/workflows/fork-relay-deploy.yml` | Builds the relay and deploys it to the Lightsail host                       |

## Ledger

Paths are globs (`*` stays in one folder, `**` crosses folders). Change: A added, M modified, D deleted.

<!-- ledger:start -->

### Fork tooling and CI

| Path                                    | Change | Reason                                                                                           |
| --------------------------------------- | ------ | ------------------------------------------------------------------------------------------------ |
| `FORK.md`                               | A      | Fork rules and this ledger; CLAUDE.md imports it                                                 |
| `FORK_DIVERGENCE.md`                    | A      | Item-by-item audit of every Microcode divergence from upstream T3 Code for review                |
| `MICROCODE.md`                          | A      | What Microcode changes, how it syncs, releases and installs                                      |
| `README.md`                             | M      | Describes the fork and links upstream's README                                                   |
| `CLAUDE.md`                             | M      | Adds `@FORK.md` so agents load the fork rules                                                    |
| `fork/**`                               | A      | Fork maintenance: sync, checks, ledger, release and deploy helpers                               |
| `.github/workflows/fork-*.yml`          | A      | Fork CI, manual upstream sync, release, TestFlight iPhone builds and iOS screenshots             |
| `.github/workflows/*.yml`               | D      | Upstream automation: needs upstream secrets and Blacksmith runners, and its crons would run here |
| `knip.jsonc`                            | M      | Entry points: fork scripts and the Node relay, and upstream scripts only deleted workflows ran   |
| `package.json`                          | M      | `fork:*` scripts                                                                                 |
| `pnpm-lock.yaml`                        | M      | Fork dependencies (JetBrains Mono and Public Sans fonts, relay's undici); regenerated on sync    |
| `scripts/fork/check-bundle-requires.ts` | A      | Fails builds whose shipped JS still loads a workspace package at runtime                         |
| `scripts/fork/app-store-connect.ts`     | A      | Installs the App Store provisioning profiles fork-ios.yml's TestFlight job signs with            |
| `scripts/fork/ios-manual-signing.rb`    | A      | Gives the generated iPhone app and extension targets manual App Store signing for TestFlight     |
| `scripts/fork/showcase-diagnostics.ts`  | A      | Keeps a screenshot and app log when an iOS showcase scene never reports ready                    |

### Identity and coexistence

| Path                                                                                                                            | Change | Reason                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------- |
| `packages/shared/src/productIdentity.ts`                                                                                        | A      | Single source of names, ids, port, schemes, state folder and release repository                          |
| `packages/shared/src/productIdentity.test.ts`                                                                                   | A      | Every identity value differs from T3 Code's                                                              |
| `packages/shared/package.json`                                                                                                  | M      | Exports `./productIdentity` and the fork modules under `./fork/*`                                        |
| `packages/shared/src/cliRelease.ts`                                                                                             | M      | CLI releases from the fork's repository or mirror, never upstream's                                      |
| `packages/shared/src/{connectAuth,remote,promptLinks,codexAuthHandoff,providerAuthReturnUrl}.ts`                                | M      | Fork URL schemes and no upstream hosted app                                                              |
| `packages/shared/src/managedPolicyFile.ts`                                                                                      | M      | Managed policy paths, registry key and template names from the fork's ids, beside T3 Code's              |
| `packages/ssh/src/{tunnel,launcherTestHarness}.ts`                                                                              | M      | Remote hosts use `~/.microcode` and `microcode`, so a remote T3 Code is untouched                        |
| `apps/server/package.json`                                                                                                      | M      | Adds the `microcode` bin; keeps `t3`, which invocation.ts reads                                          |
| `apps/server/src/{config,os-jank,httpCors,serviceLauncher}.ts`                                                                  | M      | Port 3883, `~/.microcode`, fork desktop origins and service name                                         |
| `apps/server/src/{binCli,cliVersion}.ts`                                                                                        | M      | The CLI is `microcode`; its feedback command records locally                                             |
| `apps/server/src/cli/policy.ts`                                                                                                 | M      | `microcode policy` writes templates under the fork's file names                                          |
| `apps/server/src/cliCompileCache.ts`                                                                                            | M      | CLI compile cache under the fork's cache folder, never T3 Code's                                         |
| `apps/server/src/cli/{browser,install,invocation,uninstall,update}.ts`                                                          | M      | CLI name, shims, state folder; installs and updates read the release mirror                              |
| `apps/server/src/cloud/{bootService,serviceLauncherClient}.ts`                                                                  | M      | Fork service names and CLI shims                                                                         |
| `apps/server/src/cloud/{pinnedRuntime,publicConfig}.ts`                                                                         | M      | Fork CLI name; no upstream hosted app                                                                    |
| `apps/server/src/device/{SshDeviceHost,sshDeviceScript}.ts`                                                                     | M      | Remote device files under `~/.microcode`                                                                 |
| `apps/server/src/policy/policyTemplates.ts`                                                                                     | M      | Fork preferences path, ADMX namespace and category, and hosted origin in the policy templates            |
| `apps/desktop/package.json`                                                                                                     | M      | Product name Microcode                                                                                   |
| `apps/desktop/resources/installer.nsh`                                                                                          | M      | NSIS process names (cannot import productIdentity)                                                       |
| `apps/desktop/scripts/electron-launcher.mjs`                                                                                    | M      | Dev launcher name, bundle id and schemes                                                                 |
| `apps/desktop/src/app/{DesktopApp,DesktopEnvironment,DesktopStatePaths}.ts`                                                     | M      | Desktop port, app id and state folder                                                                    |
| `apps/desktop/src/app/{DesktopCliCommand,DesktopCliShim}.ts`                                                                    | M      | The `microcode` launcher, never T3 Code's `t3`                                                           |
| `apps/desktop/src/app/{DesktopUserData,DesktopLegacyLocalStorage}.ts`                                                           | M      | Own profile folders; never adopts T3 Code's profile                                                      |
| `apps/desktop/src/app/{DesktopEarlyElectronStartup,DesktopStartupRecovery}.ts`                                                  | M      | Window class and releases link                                                                           |
| `apps/desktop/src/{compileCache,electron/ElectronProtocol}.ts`                                                                  | M      | Fork cache folder and schemes                                                                            |
| `apps/desktop/src/updates/DesktopUpdates.ts`                                                                                    | M      | The fork's release feed, on GitHub or the release mirror, is the official one                            |
| `apps/desktop/src/window/DesktopFrontendPages.ts`                                                                               | M      | Fork docs and notice instead of t3.codes                                                                 |
| `apps/desktop/src/snapShot/*.ts`                                                                                                | M      | Capture helper folders and desktop entry ids under the fork's names                                      |
| `scripts/build-desktop-artifact.ts`                                                                                             | M      | Packaged app id, names, artifacts and protocols from productIdentity; mirror update feed                 |
| `scripts/npm-launcher/t3.mjs`                                                                                                   | M      | Standalone launcher uses `~/.microcode` and the fork's releases                                          |
| `scripts/dev-runner.ts`                                                                                                         | M      | Dev ports offset from T3 Code's; live home `~/.microcode`                                                |
| `apps/mobile/fork.identity.ts`                                                                                                  | A      | Mobile names, bundle ids, schemes and env-driven Apple, Expo and Clerk settings                          |
| `apps/mobile/app.config.ts`                                                                                                     | M      | Applies fork.identity.ts; Observe off; OTA only from the fork's EAS; icon backgrounds; build number      |
| `apps/mobile/eas.json`                                                                                                          | M      | Drops upstream's App Store Connect app id                                                                |
| `apps/mobile/src/{App.tsx,features/connection/pairing.ts}`                                                                      | M      | Deep links use the fork's schemes                                                                        |
| `apps/mobile/src/widgets/{AgentActivity,AgentActivityWidget}.tsx`                                                               | M      | Widget links use the fork's scheme                                                                       |
| `apps/web/src/components/desktopUpdate.logic.ts`                                                                                | M      | Release repository from productIdentity                                                                  |
| `apps/web/public/.well-known/*.json`                                                                                            | M      | Drops T3's Apple team ids and Android signing fingerprints                                               |
| `apps/web/src/legalLinks.ts`                                                                                                    | M      | Links the fork's privacy statement                                                                       |
| `apps/desktop/src/wsl/DesktopWslEnvironment.ts`                                                                                 | M      | WSL runtime lives under ~/.microcode, never ~/.t3                                                        |
| `apps/desktop/src/wsl/wslCliCommand.ts`                                                                                         | M      | WSL runtime lives under ~/.microcode and its shim is `microcode`, never T3's                             |
| `apps/server/src/cloud/servicePreflight.ts`                                                                                     | M      | Install hint points at the fork releases and `microcode` command                                         |
| `apps/server/src/project/AgentSessionScanner.ts`                                                                                | M      | Also recognizes worktrees under ~/.microcode                                                             |
| `apps/server/src/project/ManagedProjectFolders.ts`                                                                              | M      | Generated README links the fork, not t3.codes                                                            |
| `apps/server/src/startupAccess.ts`                                                                                              | M      | Pairing hint uses the `microcode` command                                                                |
| `apps/server/src/workflows/Workflows.ts`                                                                                        | M      | Settings hint names ~/.microcode                                                                         |
| `packages/shared/src/fork/{managedPolicyNames,releaseMirror}.ts`                                                                | A      | Fork policy names and release mirror layout, shared by server, desktop and release build                 |
| `apps/server/scripts/migrate-dev-db.ts`                                                                                         | M      | Never rebuilds `~/.microcode` or T3 Code's `~/.t3`                                                       |
| `scripts/install.{sh,ps1}`                                                                                                      | M      | Installers use the fork's name, `~/.microcode`, repository and release mirror                            |
| `scripts/scenarios/**`                                                                                                          | M      | Scenarios use the fork's dev app id, scheme, ports, hosted origin and product name                       |
| `apps/mobile/src/lib/appLinking.ts`                                                                                             | M      | Recognizes the fork's URL schemes (including cached Android notification taps)                           |
| `apps/mobile/src/features/agent-awareness/androidNotifications.ts`                                                              | M      | Android notification fallback scheme from productIdentity                                                |
| `apps/mobile/modules/t3-agent-notifications/android/src/main/java/expo/modules/t3agentnotifications/AgentNotifications.kt`      | M      | Android notification fallback scheme matches URL_SCHEME (Kotlin cannot import it; a test checks it)      |
| `packages/shared/src/{threadLinks,composerContextReferences,assistantCitations,markdownHast}.ts`                                | M      | Phase 1 dual-accept for `micro-{thread,context,citation}://` alongside `t3-*://` (still emits `t3-*://`) |
| `apps/server/src/scheduledTasks/webhookTemplate.ts`                                                                             | M      | Keeps `micro-context:` mentions in webhook payloads inert alongside `t3-context:`                        |
| `apps/web/src/composerDraftStore.ts`                                                                                            | M      | Migrates both `t3-context://` and `micro-context://` links in legacy drafts                              |
| `apps/mobile/src/native/SelectableMarkdownText.tsx`                                                                             | M      | Detects both `t3-citation:` and `micro-citation:` via `hasAssistantCitations`                            |
| `apps/mobile/src/lib/enrichedLinkPresentation.ts`                                                                               | M      | Matches both `t3-thread://` and `micro-thread://` links as thread chips                                  |
| `packages/shared/src/devProxy.ts`                                                                                               | M      | Comment names `microcode://app` instead of `t3code://app`                                                |
| `apps/desktop/scripts/dev-electron.mjs`                                                                                         | M      | Dev supervisor logs use `PRODUCT_NAME` from productIdentity                                              |
| `apps/desktop/src/window/RemoteRequestHeaders.ts`                                                                               | M      | Comment names `microcode://app` instead of `t3code://app`                                                |
| `scripts/mobile-behavior/device.ts`                                                                                             | M      | Uses `APP_ID_DEV` and `URL_SCHEME_DEV` from productIdentity                                              |
| `scripts/mobile-e2e.ts`                                                                                                         | M      | Uses `URL_SCHEME_DEV` from productIdentity                                                               |
| `scripts/mobile-e2e/device.ts`                                                                                                  | M      | Uses `APP_ID_DEV` and `URL_SCHEME_DEV` from productIdentity                                              |
| `scripts/mobile-e2e/journey.ts`                                                                                                 | M      | Uses `URL_SCHEME_DEV` from productIdentity                                                               |
| `scripts/mobile-native-client.ts`                                                                                               | M      | Uses `APP_ID_DEV`, `URL_SCHEME_DEV`, and `RELEASE_REPOSITORY` from productIdentity                       |
| `.agents/skills/test-t3-mobile/scripts/pair-client.sh`                                                                          | M      | Mobile pairing helper uses the fork's dev scheme and bundle id                                           |
| `apps/mobile/src/lib/saveToMediaLibrary.ts`                                                                                     | M      | Android gallery folder named from productIdentity                                                        |
| `apps/mobile/src/features/threads/useFileChipShare.ts`                                                                          | M      | Save toast names the Android gallery folder from saveToMediaLibrary                                      |
| `apps/mobile/modules/t3-native-controls/android/src/main/java/expo/modules/t3nativecontrols/T3NativeControlsModule.kt`          | M      | Android saves into a Microcode folder (Kotlin cannot import productIdentity; a test keeps it in step)    |
| `apps/*/src/**/useStartTriage.ts`                                                                                               | M      | Triage runs the fork's CLI; the fork publishes no npm package                                            |
| `apps/web/src/lib/bootError.ts`                                                                                                 | M      | Boot-failure help uses the fork's CLI, release mirror and issue tracker                                  |
| `apps/mobile/src/features/settings/lib/legal-document-url.ts`                                                                   | M      | Legal rows link the fork's notice and privacy statement, not t3.codes                                    |
| `apps/web/src/components/InstallT3Commands.tsx`                                                                                 | M      | Installer line from the fork's origin; no Windows CLI, so no PowerShell line                             |
| `apps/web/src/components/{HostedEmptyState,auth/ConnectAgentSurface,cloud/ConnectCliAuthSurface,mcp/UseInAnotherAppDialog}.tsx` | M      | Command hints name the fork's CLI                                                                        |
| `apps/web/src/components/settings/{AddEnvironmentDialog,SavedEnvironmentRows}.tsx`                                              | M      | Command hints name the fork's CLI                                                                        |
| `apps/web/src/components/sidebar/updateEverything.logic.ts`                                                                     | M      | Update hint names the fork's CLI                                                                         |
| `apps/mobile/src/features/connection/ConnectionsNewRouteScreen.tsx`                                                             | M      | Pairing hints name the fork's CLI                                                                        |

### Telemetry and phone-home

| Path                                                                                   | Change | Reason                                                                                                                            |
| -------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `apps/server/src/fork/{phoneHomeDenylist,egressGuard,egressGuard.test}.ts`             | A      | Server egress guard; phoneHomeDenylist.ts re-exports the shared denylist for check-no-phone-home.ts                               |
| `apps/server/src/binMain.ts`                                                           | M      | Installs the egress guard                                                                                                         |
| `apps/server/src/telemetry/AnalyticsDisabled.ts`                                       | A      | No-op analytics layer                                                                                                             |
| `apps/server/src/server.ts`                                                            | M      | Provides AnalyticsDisabled instead of PostHog analytics                                                                           |
| `apps/server/src/telemetry/AnalyticsService.ts`                                        | M      | No built-in ingest key or host                                                                                                    |
| `apps/server/src/cloud/npmRelease.ts`                                                  | M      | Never asks npm about upstream's `t3` package; the newest release comes from the fork's mirror                                     |
| `packages/shared/src/relayTracing.ts`                                                  | M      | Relay client traces are never exported                                                                                            |
| `packages/shared/src/favicon.ts`                                                       | M      | No Google favicon lookups for linked hosts                                                                                        |
| `packages/contracts/src/settings.ts`                                                   | M      | Agent feedback off by default; default branch prefix `microcode`; bot question delay and 3-day inactivity default                 |
| `apps/server/src/cli/feedback.ts`                                                      | M      | Feedback reports stay local; no upstream team to send them to                                                                     |
| `apps/server/src/mcp/{OrchestratorMcpService,toolkits/feedback/tools}.ts`              | M      | Feedback tool records locally and names no recipient; a bot's secret card does not wait; a steer ends a wait                      |
| `apps/server/src/provider/agentContextBudget.json`                                     | M      | Measured MCP tool list size after the fork's tool copy changes                                                                    |
| `apps/server/src/orchestration-v2/Orchestrator.ts`                                     | M      | Feedback reports stay local; bot groups work with Thread groups off, keep their question stamp, file threads by botThreadMoves.ts |
| `packages/client-runtime/src/{feedbackRequest,work-log/threadFeed}.ts`                 | M      | Feedback cards read as saved locally                                                                                              |
| `packages/provider-core/src/server/runtimeInstructions.ts`                             | M      | Agent instructions: feedback is saved locally, never sent                                                                         |
| `apps/web/src/components/chat/FeedbackRequestCard.tsx`                                 | M      | Feedback card asks to save, not send                                                                                              |
| `apps/mobile/src/features/threads/FeedbackRequestCard.tsx`                             | M      | Feedback card asks to save, not send                                                                                              |
| `apps/web/src/components/clerk/{BrowserManagedAuthShell,ElectronManagedAuthShell}.tsx` | M      | Clerk SDK telemetry off                                                                                                           |
| `apps/mobile/src/features/cloud/CloudAuthProvider.tsx`                                 | M      | Clerk SDK telemetry off                                                                                                           |
| `apps/mobile/src/features/observability/{observe.ts,ConnectionTracesSwitch.tsx}`       | M      | Crash reports and connection traces never sent; switches hidden                                                                   |
| `apps/web/src/components/onboarding/WelcomePage.tsx`                                   | M      | No telemetry notice; the phone QR opens TestFlight, iPhone only                                                                   |
| `apps/web/src/components/settings/SettingsPanels.tsx`                                  | M      | States that no usage data is collected; Microcode default theme; hold-to-quit copy; drops dead Working toggle                     |
| `scripts/fork/check-no-phone-home.ts`                                                  | A      | Fails builds whose output names a denylisted endpoint                                                                             |
| `docs/user/{telemetry,faq}.md`                                                         | M      | Fork privacy statement and self-hosted relay                                                                                      |
| `docs/internals/08_product-analytics.md`                                               | M      | Fork note above upstream's analytics docs                                                                                         |
| `packages/shared/src/fork/phoneHomeDenylist.ts`                                        | A      | One denylist of upstream endpoints for the server and desktop guards and the build check                                          |
| `apps/desktop/src/fork/egressGuard.ts`                                                 | A      | Desktop egress guard: the default session blocks denylisted hosts                                                                 |
| `apps/desktop/src/main.ts`                                                             | M      | Installs the desktop egress guard before any window loads                                                                         |
| `apps/mobile/src/features/settings/SettingsServerControlsRouteScreen.tsx`              | M      | Feedback settings say reports are saved locally, never sent                                                                       |
| `apps/server/src/auth/McpOAuth.ts`                                                     | M      | No upstream host in the server bundle                                                                                             |
| `apps/server/src/triage/{TriageService,triagePrompt}.ts`                               | M      | Triage names the fork's repository and hosted app, never upstream's                                                               |

### Brand

| Path                                                                                                                                                                      | Change | Reason                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------- |
| `scripts/fork/brand/**`                                                                                                                                                   | A      | Build-time "T3 Code" to "Microcode" rename and the µ artwork generator                                |
| `assets/microcode/**`                                                                                                                                                     | A      | Generated µ mark, wordmarks and app icons                                                             |
| `assets/README.md`                                                                                                                                                        | M      | Fork asset pipeline note                                                                              |
| `scripts/lib/brand-assets.ts`                                                                                                                                             | M      | Points brand asset paths at assets/microcode                                                          |
| `apps/{web,server,desktop}/vite.config.ts`                                                                                                                                | M      | Registers the rebrand plugin; desktop boot files inline workspace imports                             |
| `apps/mobile/{babel,metro}.config.js`                                                                                                                                     | M      | Registers the rebrand Babel plugin and catalog transformer                                            |
| `apps/web/src/branding.ts`                                                                                                                                                | M      | Product name from productIdentity; downloads link the release mirror; the phone link opens TestFlight |
| `apps/{web,mobile}/src/components/T3Wordmark.tsx`                                                                                                                         | M      | Draws the µ glyph                                                                                     |
| `apps/web/src/components/{T3AppIcon,sidebar/SidebarChrome}.tsx`                                                                                                           | M      | Microcode icon and wordmark label                                                                     |
| `apps/mobile/src/components/brandAssets.ts`                                                                                                                               | M      | Microcode icons                                                                                       |
| `apps/desktop/src/app/DesktopAssets.ts`                                                                                                                                   | M      | Microcode icons in the source tree                                                                    |
| `apps/web/public/{*.png,*.ico,manifest.webmanifest}`                                                                                                                      | M      | Generated Microcode web icons and manifest                                                            |
| `apps/mobile/assets/**`                                                                                                                                                   | A/M    | Generated Microcode launcher, splash, widget and welcome artwork                                      |
| `apps/mobile/src/features/threads/{LinkRequestCard,McpAppWebView}.tsx`                                                                                                    | M      | Product and relay names from productIdentity                                                          |
| `apps/mobile/src/features/threads/{ThreadComposer,ThreadNavigationSidebar,ThreadQueueControl}.tsx`                                                                        | M      | Product name from productIdentity                                                                     |
| `apps/mobile/src/state/use-thread-composer-state.ts`                                                                                                                      | M      | Product name in side chat copy                                                                        |
| `t3.json`                                                                                                                                                                 | M      | Worktree icon uses the Microcode dev artwork                                                          |
| `apps/{web,mobile}/src/components/MicrocodeWordmark.tsx`                                                                                                                  | A      | Monospace `microcode` wordmark with a cursor                                                          |
| `apps/web/src/components/clerk/T3ConnectSidebarSignIn.tsx`                                                                                                                | M      | Settings sidebar says "Sign in to Connect"; the rebranded name overflowed                             |
| `apps/web/src/components/settings/SettingsFontPreviews.tsx`                                                                                                               | M      | Terminal preview prompt shows the fork's repository folder                                            |
| `apps/web/src/components/ui/standalone-page.tsx`                                                                                                                          | M      | Standalone page header uses MicrocodeWordmark                                                         |
| `apps/mobile/src/components/CompactBrandTitle.tsx`                                                                                                                        | M      | Header lockup uses MicrocodeWordmark; label from productIdentity                                      |
| `apps/web/src/components/chat/{McpAppFrame,ThreadDetailsMachineLoad}.tsx`                                                                                                 | M      | Product name from productIdentity                                                                     |
| `apps/web/src/components/mcp/mcpApps.ts`                                                                                                                                  | M      | Connector name in add-connector links from productIdentity                                            |
| `apps/web/src/components/settings/{AcpSessionManagementSection,CodexSetupSection,DiagnosticsSettings,LabsSettingsPanel,ResourceTelemetryDiagnostics,StorageSettings}.tsx` | M      | Product name from productIdentity in settings copy                                                    |
| `apps/web/src/connection/platform.ts`                                                                                                                                     | M      | Product name from productIdentity in the pairing error                                                |
| `apps/mobile/src/features/cloud/ConnectOnboardingRouteScreen.tsx`                                                                                                         | M      | Account name from productIdentity                                                                     |
| `apps/mobile/src/features/settings/{SettingsRouteScreen,ThreadSettingsSections}.tsx`                                                                                      | M      | Account label from productIdentity; Settled is called Archived                                        |
| `apps/mobile/src/state/use-remote-environment-registry.ts`                                                                                                                | M      | Account name from productIdentity                                                                     |
| `apps/mobile/src/widgets/subscriptionUsageSnapshot.ts`                                                                                                                    | M      | Widget text names the product from productIdentity                                                    |
| `apps/mobile/src/widgets/{SubscriptionUsage,SubscriptionUsage.android}.tsx`                                                                                               | M      | Fallback text says T3 Code so the build rebrand names the product (widgets have no imports)           |
| `apps/web/src/fork/mobileAppStores.ts`                                                                                                                                    | A      | About links TestFlight, the fork's only iPhone channel; no store listings                             |
| `apps/web/src/components/settings/MobileAppSettingsRow.tsx`                                                                                                               | M      | Uses mobileAppStores.ts instead of upstream's App Store and Google Play links                         |
| `apps/web/src/components/settings/BranchNamingSettings.tsx`                                                                                                               | M      | Branch-prefix examples follow the fork's default prefix                                               |
| `apps/{web,mobile,desktop}/src/i18n/translations/*.json`                                                                                                                  | M      | Regenerated for the fork's copy; renamed messages keep their translations                             |

### Theme

| Path                                                                                          | Change | Reason                                                                                                           |
| --------------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------- |
| `packages/shared/src/themes/microcode.ts`                                                     | A      | The Microcode theme (palette, fonts, radius, raised surfaces and shadows)                                        |
| `packages/shared/src/{themePalettes,mobileTheme}.ts`                                          | M      | Registers the Microcode theme as the default                                                                     |
| `apps/web/src/microcodeFonts.ts`                                                              | A      | Loads Public Sans and JetBrains Mono for the theme                                                               |
| `apps/web/src/main.tsx`                                                                       | M      | Imports microcodeFonts                                                                                           |
| `apps/web/package.json`                                                                       | M      | JetBrains Mono and Public Sans font dependencies                                                                 |
| `apps/web/src/{appearanceFonts,hooks/useTheme}.ts`                                            | M      | Microcode default theme and its fonts                                                                            |
| `apps/web/src/components/settings/{ThemeSettings,ThemePreviewCircles,TypographySettings}.tsx` | M      | Settings show the Microcode default theme and fonts                                                              |
| `apps/web/index.html`                                                                         | M      | Boot palette for the Microcode canvas                                                                            |
| `apps/desktop/src/window/DesktopWindow.ts`                                                    | M      | Pre-paints the window with the theme canvas; closing it on a Mac hides it; pop-out throttling follows visibility |
| `apps/mobile/generated-uniwind-*`                                                             | M      | Generated from the theme registry (vp run generate)                                                              |
| `apps/mobile/uniwind-types.d.ts`                                                              | M      | Uniwind's theme types list the Microcode themes (regenerated, fork/generated.txt)                                |
| `packages/terminal-ghostty/src/surface.ts`                                                    | M      | Terminal uses JetBrains Mono first                                                                               |
| `apps/web/src/components/CommandPaletteThemeItems.tsx`                                        | M      | Command palette lists the Microcode theme first                                                                  |

### Mobile Console look

| Path                                                                                                                                 | Change | Reason                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------ | ---------------------------------------------------------------------------------------------- |
| `apps/mobile/src/fork/{consoleFonts,consoleStyle}.ts`                                                                                | A      | Public Sans and JetBrains Mono as defaults; the Console surfaces for the Microcode theme only  |
| `apps/mobile/src/fork/console.css`                                                                                                   | A      | The `font-chrome` utility for timestamps, timings and the model chip                           |
| `apps/mobile/global.css`                                                                                                             | M      | Imports console.css; first-frame fonts are the Microcode defaults                              |
| `apps/mobile/src/lib/{fontFamilies,mobileThemeRuntime}.ts`                                                                           | M      | Registers the Microcode fonts as defaults; sets `--font-chrome` per theme                      |
| `apps/mobile/src/persistence/mobile-preferences.ts`                                                                                  | M      | A saved choice of the Microcode fonts survives a reload                                        |
| `apps/mobile/src/features/settings/appearance/sections/TextAppearanceSection.tsx`                                                    | M      | Font menus list Public Sans and JetBrains Mono                                                 |
| `apps/mobile/src/components/{ComposerSurface,ComposerToolbar,ComposerModelControl}.tsx`                                              | M      | Console composer slab, focus border, send button glow and mono model chip                      |
| `apps/mobile/src/features/threads/ComposerCommandPopover.tsx`                                                                        | M      | Raised Console popover                                                                         |
| `apps/mobile/src/native/{CodeBlockFrame,EnrichedMarkdownText,T3ComposerEditor.ios}.tsx`                                              | M      | Console code blocks; ember caret under the Microcode theme                                     |
| `apps/mobile/modules/t3-composer-editor/ios/T3ComposerEditorView.swift`                                                              | M      | Optional caret tint; chip medium face follows the active font instead of DM Sans               |
| `apps/mobile/modules/t3-composer-editor/android/src/main/java/expo/modules/t3composereditor/{T3ComposerEditorView,T3ContextChip}.kt` | M      | Chip medium face follows the active font instead of DM Sans                                    |
| `scripts/mobile-showcase{,.config,-environment}.ts`                                                                                  | M      | Screenshot harness builds the fork's app id and project, Microcode theme, a code-block fixture |

### Mobile side chats

| Path                                                                                                       | Change | Reason                                                                            |
| ---------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------- |
| `apps/mobile/src/features/threads/{SideChatPullIndicator.tsx,sideChatPull*.ts}`                            | A      | Pull past the end of a thread to start a side chat                                |
| `apps/mobile/src/features/threads/{useDiscardUnusedSideChat,useSideChatActions,useSideChatPullGesture}.ts` | A      | Side chat actions, gesture state and cleanup of unused empty ones                 |
| `apps/mobile/src/features/threads/Thread{DetailScreen,Feed,Header,RouteScreen}.tsx`                        | M      | Wires the pull gesture, side chat menu items, parent link and bots' conversations |
| `apps/mobile/src/features/threads/useStartSideChat.ts`                                                     | M      | Empty side chats take the parent's draft model                                    |
| `apps/mobile/src/features/threads/ThreadSideChatsRow.tsx`                                                  | M      | Side chat chips get a 44pt touch target                                           |

### Web side chats

| Path                                          | Change | Reason                                                                                   |
| --------------------------------------------- | ------ | ---------------------------------------------------------------------------------------- |
| `apps/web/src/components/RightPanelSheet.tsx` | M      | The narrow-window panel sheet focuses itself, so the active tab stays scrolled into view |
| `apps/web/src/lib/workspaceFocus.ts`          | M      | A phone's collapsed composer row takes panel focus, not "Add to chat" and its tooltip    |

### Self-hosted relay

| Path                                                      | Change | Reason                                                                                                       |
| --------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------ |
| `infra/relay/{.gitignore,deploy/**,src/node/**}`          | A      | Runs the relay as a Node service on one VM (Postgres, Caddy) instead of Cloudflare                           |
| `infra/relay/package.json`                                | M      | Node build and start scripts; undici                                                                         |
| `packages/shared/src/fork/relayPlans.ts`                  | A      | The self-hosted relay offers no T3 Chat plans; clients drop that upgrade copy                                |
| `apps/web/src/components/clerk/T3ConnectAccountPages.tsx` | M      | Hides the T3 Chat account page                                                                               |
| `apps/web/src/components/cloud/TunnelUsage.tsx`           | M      | Tunnel limit alert names the relay operator, not paid plans                                                  |
| `packages/client-runtime/src/relay/errorPresentation.ts`  | M      | Tunnel limit error drops the T3 Chat upgrade advice                                                          |
| `infra/relay/src/agentActivity/ApnsClient.ts`             | M      | Extra APNs headers and priority 5 for bots' pushes                                                           |
| `infra/relay/src/agentActivity/ApnsDeliveries.ts`         | M      | Card alerts skip silenced threads; exports three helpers for bots' pushes; disables iOS Live Activity pushes |
| `infra/relay/src/agentActivity/AgentActivityPublisher.ts` | M      | Disable iOS Live Activity aggregates, replay, and idle-end cron while keeping alert pushes and Android       |
| `infra/relay/stories/AgentActivityAndPush.story.ts`       | M      | Stories expect alert pushes only, because iOS Live Activity delivery is removed                              |

### User docs

| Path           | Change | Reason                                                                                                             |
| -------------- | ------ | ------------------------------------------------------------------------------------------------------------------ |
| `docs/user/**` | M      | Rebranded for Microcode: `microcode` CLI, `~/.microcode`, release mirror, no stores or T3 cloud; Settle is Archive |

### Naming

| Path                                                                                                                                                      | Change | Reason                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------- |
| `apps/desktop/gnome-extension/*`                                                                                                                          | M      | The GNOME capture extension carries Microcode's uuid, bus name and client ids, beside T3 Code's                      |
| `apps/desktop/src/fork/gnomeCaptureIdentity.ts`                                                                                                           | A      | Derives the GNOME extension's ids from productIdentity; its test keeps the raw JS in step                            |
| `apps/desktop/src/backend/DesktopBackendRecoveryDirectory.ts`                                                                                             | M      | Recovery records live in a Microcode folder, not T3 Code's                                                           |
| `apps/desktop/src/{backend/DesktopHomeOwner,wsl/DesktopWslBackend}.ts`                                                                                    | M      | Recovery hints name the fork's installer, never `npx t3`                                                             |
| `apps/desktop/src/shell/DesktopShellEnvironment.ts`                                                                                                       | M      | Recognizes Microcode AppImage mounts on PATH                                                                         |
| `apps/mobile/modules/t3-native-controls/ios/{T3NativeControlsModule,T3NativeImageViewer}.swift`                                                           | M      | Native permission and save copy names Microcode (Swift cannot import productIdentity; a test keeps it in step)       |
| `apps/mobile/modules/t3-composer-editor/{ios/T3ComposerEditorModule.swift,android/src/main/java/expo/modules/t3composereditor/T3ComposerEditorModule.kt}` | M      | Composer native copy names Microcode; detects `t3-thread://v2/`, `micro-thread://v2/` and hosted thread links        |
| `apps/mobile/src/features/settings/{SettingsThreadRowsRouteScreen,appearance/components/AppearancePreviews,components/BranchNamingSettings}.tsx`          | M      | Settings previews and branch examples use fork samples and the default prefix                                        |
| `apps/server/src/bin.ts`                                                                                                                                  | M      | The Linux process name is `microcode`, not `t3`                                                                      |
| `apps/server/src/{serverOwnership,cli/pair}.ts`                                                                                                           | M      | Ownership and version-mismatch hints use `microcode`, never `npx t3`                                                 |
| `apps/server/src/{mcp/McpHttpServer,provider/CodexAuthCallbackPage}.ts`                                                                                   | M      | Product name in MCP and sign-in copy; a bot's conversation gets group tools with Thread groups off                   |
| `apps/server/src/preview/ServerBrowserStream.ts`                                                                                                          | M      | Browser setup hint runs `microcode`, never `npx t3`                                                                  |
| `packages/client-runtime/src/preview/serverBrowserStream.ts`                                                                                              | M      | Browser setup hint runs `microcode`, never `npx t3`                                                                  |
| `apps/server/src/process/agentScope.ts`                                                                                                                   | M      | systemd slices and scopes named after the fork's service                                                             |
| `apps/server/src/{peer/handoff/HandoffGit,vcs/GitVcsDriver}.ts`                                                                                           | M      | Commits written to users' repos carry Microcode's identity                                                           |
| `packages/source-control-github/src/server/githubStackRebase.ts`                                                                                          | M      | Stack-rebase commits carry Microcode's identity                                                                      |
| `packages/shared/src/fork/{commitIdentity,docsUrl,cliInstall,previewSamples}.ts`                                                                          | A      | Fork commit identity, docs links, installer command and settings preview samples                                     |
| `apps/web/src/components/settings/{MultipleAccountsNote.tsx,settingsSearch.ts}`                                                                           | M      | Help links open the fork's docs; command search names the fork's CLI; no Scheduled tasks page or dead Working toggle |
| `apps/web/src/components/workflows/WorkflowInbox.tsx`                                                                                                     | M      | Help link opens the fork's docs                                                                                      |
| `packages/contracts/src/environmentHttp.ts`                                                                                                               | M      | Troubleshooting links open the fork's docs                                                                           |
| `apps/web/src/versionSkew.ts`                                                                                                                             | M      | Manual update commands use the fork's CLI or installer, never an npm runner; compares fork build numbers             |
| `packages/client-runtime/src/githubStarPrompt.ts`                                                                                                         | M      | No GitHub star prompt; the fork's repository is private                                                              |
| `packages/client-runtime/src/threadRowPreviewThreads.ts`                                                                                                  | M      | Settings previews show fork sample names                                                                             |
| `packages/contracts/src/t3ProjectFile.ts`                                                                                                                 | M      | New t3.json files point `$schema` at the fork's web app; settle script descriptions say archive                      |
| `scripts/fork/write-project-schema.ts`                                                                                                                    | A      | Writes the t3.json schema into the web build the release deploys                                                     |
| `packages/shared/src/{git,paletteSearch}.ts`                                                                                                              | M      | Default branch prefix `microcode`; legacy t3 branches still recognized                                               |
| `skills/t3-workflows/SKILL.md`                                                                                                                            | M      | The workflow skill uses `microcode` and `~/.microcode`                                                               |

### Tests

| Path                 | Change | Reason                                                      |
| -------------------- | ------ | ----------------------------------------------------------- |
| `**/*.test.{ts,tsx}` | A/M    | Upstream tests updated for the fork's identity and defaults |

### Quit shortcut

| Path                                          | Change | Reason                                                                            |
| --------------------------------------------- | ------ | --------------------------------------------------------------------------------- |
| `apps/web/src/components/QuitHoldOverlay.tsx` | M      | Hold mode hint no longer promises a double press, which upstream stopped honoring |

### Archive replaces Settle

| Path                                                                                                                                         | Change | Reason                                                                                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/server/src/fork/retireThreadArchive.ts`                                                                                                | A      | Old clients' and agents' thread Archive becomes Settle; startup moves old archived threads into Archived                                         |
| `apps/server/src/{orchestration-v2/ThreadMessageIntake,server}.ts`                                                                           | M      | Routes client archive commands through retireThreadArchive.ts and starts its conversion sweep                                                    |
| `apps/server/src/mcp/toolkits/thread/{handlers,tools}.ts`                                                                                    | M      | Agents' archive and unarchive act as settle and unsettle; tool text calls settling Archive; no bot question stamp; bots move threads in one call |
| `apps/server/src/mcp/{WorktreeMcpService,toolkits/attachment/handlers,toolkits/project/tools}.ts`                                            | M      | Agent-facing messages use Archive for settling and no longer mention the old thread archive                                                      |
| `apps/server/src/orchestration-v2/{GuestShareDecider,ThreadManagementService}.ts`                                                            | M      | Messages no longer describe the old thread archive as a state users can reach                                                                    |
| `apps/server/src/{peer/handoff/ThreadHandoff,scheduledTasks/ScheduledTaskService,storageCleanup,ws}.ts`                                      | M      | User-facing messages say archive where they said settle; a moved agent hears which questions to ask and which wake to set again                  |
| `apps/server/stories/ThreadLifecycle.story.ts`                                                                                               | M      | Story expects the archive wording of settle blockers                                                                                             |
| `packages/provider-core/src/server/orchestrationInstructions.ts`                                                                             | M      | Agents learn that users' Archive is the settle action                                                                                            |
| `packages/contracts/src/orchestratorMcp.ts`                                                                                                  | M      | Tool schemas describe settled as Archived and the old archived flag as legacy; groups omit the bot's stamps                                      |
| `evals/mcp-tool-use/cases/{orchestration,projects}.ndjson`                                                                                   | M      | Cases for archiving a thread (settle) and a project control case                                                                                 |
| `packages/client-runtime/src/state/{threadListLayout,threadOrder,threadSelection}.ts`                                                        | M      | Drag labels read Archive; swipe and bulk actions never fall back to the old thread Archive                                                       |
| `packages/shared/src/projectScriptsCopy.ts`                                                                                                  | M      | Script labels say "on archive"                                                                                                                   |
| `apps/web/src/components/{CommandPalette.logic,Sidebar,projectScriptEditor,threadActionMenu.logic}.ts*`                                      | M      | Settle reads as Archive; the old thread Archive leaves menus and the palette                                                                     |
| `apps/web/src/components/{chat/ThreadStatusLine,chat/useThreadLifecycle,settings/KeybindingsSettings.logic,settings/ProjectActionsList}.ts*` | M      | Settle reads as Archive                                                                                                                          |
| `apps/web/src/components/sidebar/{SidebarThreadGroup,SidebarThreadRow}.tsx`                                                                  | M      | Sidebar settle buttons, badges and group actions read Archive and Unarchive; groups offer Turn into bot; status shows as its icon                |
| `apps/web/src/hooks/{useThreadActionMenu,useThreadActions}.ts`                                                                               | M      | Settle toasts and undo read as Archive; the old thread Archive leaves the menus                                                                  |
| `apps/web/src/routes/_chat.settings.archived.tsx`                                                                                            | M      | The old Archive settings page redirects to Threads settings                                                                                      |
| `apps/mobile/src/Stack.tsx`                                                                                                                  | M      | The old Archive settings link opens Threads settings                                                                                             |
| `apps/mobile/src/features/{home/ThreadUndoNotice.tsx,home/useThreadListActions.ts,issues/IssueRouteScreen.tsx,keyboard/CommandPalette.tsx}`  | M      | Settle reads as Archive; the old thread Archive leaves the palette                                                                               |
| `apps/mobile/src/features/pull-requests/{pullRequestAgentTasks,usePullRequestAgentActions}.ts`                                               | M      | Linked threads read Archived when settled                                                                                                        |
| `apps/mobile/src/features/settings/{components/AutoSettleDaysField.tsx,components/settings-page-targets.ts,settings-search.ts}`              | M      | Auto-archive copy; the old Archive and Scheduled tasks pages are unreachable                                                                     |
| `apps/mobile/src/features/threads/{ThreadArrangementSheet.tsx,ThreadListSelectionBar.tsx,thread-list-items.tsx,threadList.ts}`               | M      | Settle reads as Archive; the old thread Archive leaves swipes, menus and bulk actions; groups offer Turn into bot; status shows as its icon      |
| `apps/mobile/src/state/threadOutboxDelivery.ts`                                                                                              | M      | Undeliverable-thread toast no longer says to unarchive                                                                                           |

### Host CLI

| Path                            | Change | Reason                                                                                   |
| ------------------------------- | ------ | ---------------------------------------------------------------------------------------- |
| `apps/server/src/cli/thread.ts` | M      | `thread send --mode` steers, queues, auto-delivers or restarts, as `t3_thread_send` does |

### Task steps

| Path                                                         | Change | Reason                                                                                                                                      |
| ------------------------------------------------------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/provider-core/src/server/taskSteps.ts`             | A      | Asks every agent to break work into short steps                                                                                             |
| `apps/server/src/fork/claudeTaskSteps.ts`                    | A      | Turns on Claude's task tools and starts a new list for a new request                                                                        |
| `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts` | M      | Uses claudeTaskSteps.ts for the process environment and task list; a bot's question tool holds no turn; a steer moves parallel commands too |
| `apps/web/src/fork/LiveTaskSteps.tsx`                        | A      | The agent's steps, checked off live under the working line                                                                                  |
| `apps/web/src/components/ChatView.tsx`                       | M      | LiveTaskSteps, chat scroll containment, bot Stopping line, and worker-to-bot parent links                                                   |
| `apps/web/src/components/chat/MessagesTimeline.logic.ts`     | M      | Hides duplicate active-run todo rows and keeps compaction visible in bot chats                                                              |

### Mobile

| Path                                                                                                                                                       | Change | Reason                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------ |
| `apps/mobile/src/features/threads/{ThreadSettingsSheet.tsx,thread-preview-route.tsx,thread-route-state.test.ts,use-thread-settings-sheet-presentation.ts}` | M      | Keep the model picker on the owning chat and scope presentation and dismissal to that chat |
| `apps/mobile/src/fork/thread-settings-navigation.ts`                                                                                                       | A      | Scope picker dismissal to the focused route                                                |
| `apps/mobile/src/features/voice-input/VoiceInputProvider.tsx`                                                                                              | M      | Records through the PCM stream when the cloud provider transcribes live                    |
| `apps/mobile/src/features/voice-input/environmentTranscriber.ts`                                                                                           | M      | Optional live transcript before the upload                                                 |
| `apps/mobile/src/features/voice-input/lazyVoiceRecorder.ts`                                                                                                | M      | Adds the `live` recorder kind                                                              |
| `apps/mobile/src/features/voice-input/voiceDestination.ts`                                                                                                 | M      | Opens the live cloud stream for OpenAI dictation on iPhone                                 |
| `apps/mobile/src/fork/liveDictation.ts`                                                                                                                    | A      | iPhone microphone stream for live cloud dictation, with a WAV fallback                     |
| `apps/mobile/package.json`                                                                                                                                 | M      | react-native-webrtc for calls; dev and showcase scripts use the fork's URL schemes         |
| `apps/mobile/src/components/ui/AppSymbol.android.tsx`                                                                                                      | M      | Phone and muted microphone symbols for calls                                               |
| `apps/mobile/src/components/ui/ListSection.tsx`                                                                                                            | M      | Console section header typography and hairline grouped cards                               |
| `apps/mobile/src/components/ui/Chip.tsx`                                                                                                                   | M      | Hairline architectural filter chips under the Microcode Console theme                      |
| `apps/mobile/src/features/threads/useSendMotion.tsx`                                                                                                       | A      | Floats a sent message from the composer into the thread                                    |
| `apps/mobile/src/features/home/HomeScreen.tsx`                                                                                                             | M      | Shows HomeBots above the thread list; pull to refresh, also when empty                     |
| `apps/mobile/src/fork/useThreadWake.ts`                                                                                                                    | A      | The line at the end of a thread that says what its sleeping agent waits for                |
| `apps/mobile/src/features/settings/environment-maintenance.ts`                                                                                             | M      | Finds the newest release on the fork's mirror; GitHub's pages need a login                 |
| `apps/mobile/src/features/threads/thread-list-shelf-anchor.tsx`                                                                                            | M      | Working lists first, so it is not one of the shelves at the bottom                         |
| `apps/mobile/src/features/threads/thread-row-emphasis.ts`                                                                                                  | M      | Busy rows keep full strength                                                               |
| `apps/mobile/src/features/threads/use-thread-list-shelf-preferences.ts`                                                                                    | M      | The Working section starts open                                                            |
| `apps/mobile/src/features/threads/useThreadList.ts`                                                                                                        | M      | Passes where the Working section ends                                                      |
| `apps/mobile/src/fork/ThreadActivityRing.tsx`                                                                                                              | A      | Moving ring for working and waiting threads, and the rule below Working                    |
| `apps/mobile/plugins/withoutIosPersonalTeamCapabilities.cjs`                                                                                               | M      | Strips the time-sensitive entitlement for personal teams                                   |
| `apps/mobile/src/features/settings/SettingsNotificationsRouteScreen.tsx`                                                                                   | M      | Mounts the Bots section; clearer switch copy                                               |
| `apps/mobile/src/connection/platform.ts`                                                                                                                   | M      | A pull to refresh wakes the connections                                                    |
| `apps/mobile/src/fork/ThreadListRefreshControl.tsx`                                                                                                        | A      | Pull to refresh for bots and threads on iPhone and iPad                                    |
| `apps/mobile/src/fork/foregroundInterval.ts`                                                                                                               | A      | AppState-aware foreground interval and timeout helpers for mobile polling and clocks       |
| `apps/mobile/src/fork/foregroundTimers.ts`                                                                                                                 | A      | Pure AppState-aware timer scheduler backing foregroundInterval.ts and its unit tests       |
| `apps/mobile/src/components/RelativeTime.tsx`                                                                                                              | M      | Pause per-row relative-time timers when backgrounded or off-screen                         |
| `apps/mobile/src/features/connection/LinkedEnvironmentsSection.tsx`                                                                                        | M      | Pause 60s peer-link clock while backgrounded and catch up on resume                        |
| `apps/mobile/src/features/pull-requests/guide/useReviewGuide.ts`                                                                                           | M      | Pause 5s review-guide polling while backgrounded and catch up on resume                    |
| `apps/mobile/src/features/pull-requests/usePullRequestLiveChecks.ts`                                                                                       | M      | Pause PR check polling while backgrounded and catch up on resume                           |
| `apps/mobile/src/features/settings/ReadAloudSection.tsx`                                                                                                   | M      | Pause 1s read-aloud model download polling while backgrounded                              |
| `apps/mobile/src/features/settings/SettingsScheduledTasksRouteScreen.tsx`                                                                                  | M      | Pause 60s scheduled-tasks clock while backgrounded and catch up on resume                  |
| `apps/mobile/src/features/settings/VoiceModelSection.tsx`                                                                                                  | M      | Pause 1s speech-model download polling when unfocused or backgrounded                      |
| `apps/mobile/src/features/threads/use-visible-second-clock.ts`                                                                                             | M      | Pause 10Hz/1Hz elapsed clocks in hidden tabs and occluded primary columns                  |
| `apps/mobile/src/features/agent-awareness/agentLiveActivity.ios.ts`                                                                                        | M      | Remove iOS Live Activity startup and return empty stubs                                    |
| `apps/mobile/src/features/agent-awareness/registrationPayload.ts`                                                                                          | M      | Always send `liveActivitiesEnabled: false` on iOS while keeping Android                    |
| `apps/mobile/src/features/agent-awareness/remoteRegistration.ts`                                                                                           | M      | Remove iOS Live Activity arming/priming/registration while keeping AgentActivityWidget     |
| `apps/mobile/src/fork/HomeAttentionRail.tsx`                                                                                                               | A      | Collapsible Quiet Rail above Home and sidebar showing only blocked or stalled threads      |
| `apps/mobile/modules/t3-native-controls/ios/T3ScrollEdgeBleedView.swift`                                                                                   | M      | Clear `contentScrollView` on detach before Fabric recycles scroll views across iOS screens |
| `apps/mobile/src/fork/ThreadInstructionsSheet.tsx`                                                                                                         | A      | Mobile sheet to view, edit, or clear any thread's standing custom instructions             |
| `apps/mobile/src/fork/WokeUpRow.tsx`                                                                                                                       | A      | Compact single-line wake divider on mobile with tap-to-expand full wake note               |
| `apps/mobile/src/features/threads/LinkedPullRequestList.tsx`                                                                                               | M      | Shows watch badge on merged PRs with pending post-merge deploy targets                     |
| `apps/mobile/src/features/threads/ThreadBackgroundWorkSheet.tsx`                                                                                           | M      | Shows pending post-merge deploy targets on watched merged PR rows                          |
| `apps/mobile/src/features/threads/useLinkedPullRequestActions.ts`                                                                                          | M      | Keeps Stop watching action available on merged PRs with active deploy watches              |
| `apps/mobile/src/features/layout/AdaptiveWorkspaceLayout.tsx`                                                                                              | M      | Keep the inspector column while a sheet covers iOS; Files stays on the split Thread        |
| `apps/mobile/src/features/threads/thread-inspector-navigation.ts`                                                                                          | M      | Keep split chats when opening Agents, Files, Git, or a file preview                        |
| `apps/mobile/src/features/threads/thread-inspector-preview.tsx`                                                                                            | M      | Keep the side chat mounted while a sheet covers the host thread                            |
| `apps/mobile/src/features/files/FileMarkdownPreview.tsx`                                                                                                   | M      | Open markdown file links beside the chat on a split instead of pushing ThreadFile          |
| `apps/mobile/src/features/files/ThreadFilesRouteScreen.tsx`                                                                                                | M      | Preview inspector files beside the chat; Back from a pushed file returns to the tree       |
| `apps/mobile/src/features/threads/PendingUserInputCard.tsx`                                                                                                | M      | Question file links preview beside the chat on a split                                     |
| `apps/mobile/src/features/threads/thread-file-inspector-preview.tsx`                                                                                       | A      | Renders ThreadFile in the inspector so the conversation stays on screen                    |
| `apps/mobile/src/state/mediaActions.ts`                                                                                                                    | M      | Open in file viewer keeps a split chat and shows the file beside it                        |
| `apps/mobile/src/features/home/HomeRouteScreen.tsx`                                                                                                        | M      | Opening a thread from the compact popout closes the list                                   |
| `apps/mobile/src/features/home/home-route-visibility.ts`                                                                                                   | M      | Home list work runs while the compact thread-list popout is showing                        |
| `apps/mobile/src/features/layout/createWorkspaceStackNavigator.ios.tsx`                                                                                    | M      | Compact iPhone threads host the left thread-list popout                                    |
| `apps/mobile/src/features/layout/workspace/useAndroidWorkspaceNavigation.ts`                                                                               | M      | Compact iPhone Back on a root thread opens the thread-list popout                          |
| `apps/mobile/src/fork/ComposerSyncNotice.tsx`                                                                                                              | A      | Gentle syncing notice above the composer that does not block typing or scroll              |
| `apps/mobile/src/fork/ReleaseChangelogNotice.tsx`                                                                                                          | A      | Shows the release commit-name bullets once after a TestFlight update                       |
| `apps/mobile/src/fork/threadListPopout.tsx`                                                                                                                | A      | Compact iPhone thread list as a left popout, including a left-edge swipe over a side chat  |

### Server

| Path                                                             | Change | Reason                                                                                                                                       |
| ---------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/server/src/environment/ServerEnvironment.ts`               | M      | Advertises `cloudVoiceStreaming`                                                                                                             |
| `apps/server/src/fork/LiveCloudSpeech.ts`                        | A      | Streams dictation to OpenAI while the person speaks; uploads the recording if that fails                                                     |
| `apps/server/src/fork/upsampleSpeech.ts`                         | A      | 16 kHz dictation audio to the 24 kHz OpenAI's live models read                                                                               |
| `apps/server/src/speech/CloudSpeech.ts`                          | M      | Exposes the saved key and transcript finishing to the fork’s live services                                                                   |
| `apps/server/src/speech/stream.ts`                               | M      | The voice socket can stream to a cloud provider                                                                                              |
| `apps/server/src/mcp/McpInvocationContext.ts`                    | M      | Offers the thread group tool to the owner's CLI, which assigns bots with it                                                                  |
| `apps/server/src/fork/threadWakes.ts`                            | A      | `wake_me`: agents choose their next wake; the server runs their checks without a model, retries failed wakes and asks for a missing next one |
| `apps/server/src/mcp/toolkits/orchestrator/handlers.ts`          | M      | Handles `wake_me`; a bot cannot stop its own conversation                                                                                    |
| `apps/server/src/mcp/toolkits/orchestrator/tools.ts`             | M      | Declares `wake_me`; only older conversations are offered the scheduling tools                                                                |
| `apps/server/src/mcp/toolkits/project/handlers.ts`               | M      | A bot hears back from threads it launches without asking to; their brief carries its notes                                                   |
| `apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts`      | M      | Sends a bot its instructions; its question tool holds no turn; older conversations keep their scheduling text                                |
| `apps/server/src/orchestration-v2/runtimeLayer.ts`               | M      | Adds bots to the runtime policy; runs the scheduler for wakes alone                                                                          |
| `apps/server/src/auth/RpcAuthorization.ts`                       | M      | Read scope for `pullRequests.checkLogs`                                                                                                      |
| `apps/server/src/observability/RpcInstrumentation.ts`            | M      | Traces the check log and rerun RPCs as pull request calls                                                                                    |
| `apps/server/src/pullRequest/PullRequestService.ts`              | M      | Advertises check logs and reruns; passes the bypass-rules merge and its permission                                                           |
| `apps/server/src/orchestration-v2/ProjectionStore.ts`            | M      | The relay's thread rows say whether a thread is a bot's; no run waits on its secret cards                                                    |
| `apps/server/src/orchestration-v2/ProviderTurnControlService.ts` | M      | A message steered into a bot's turn names its open questions; marks automatic steers                                                         |
| `apps/server/src/fork/steerMoves.ts`                             | A      | A steer moves running work to the background or ends a wait; notices do neither                                                              |
| `apps/server/src/peer/PeerForwarding.ts`                         | M      | A steer ends a wait on a thread in a linked environment                                                                                      |
| `apps/server/src/fork/retireAutomations.ts`                      | A      | No scheduled tasks: pauses saved ones, refuses new ones, and drops their tools from each conversation when it is compacted                   |
| `apps/server/src/mcp/McpToolExposure.ts`                         | M      | A search for reminders finds `wake_me`                                                                                                       |
| `apps/server/src/orchestration-v2/ThreadSettlementService.ts`    | M      | Protects scheduled work and sweeps completed, read bot work without running settle hooks                                                     |
| `apps/server/src/provider/CodexDeveloperInstructions.ts`         | M      | Older conversations keep the instructions that name `schedule_task`                                                                          |
| `apps/server/testkit/ScheduledTaskHarness.ts`                    | M      | Can run the wakes-only scheduler                                                                                                             |
| `apps/server/src/orchestration-v2/ContextHandoffService.ts`      | M      | Copies the agent never got stay out of its handoff                                                                                           |
| `apps/server/src/fork/codexThreadInstructions.ts`                | A      | UTF-8 4,000-byte chunker for Codex `t3_code_zz_thread_instructions_*` context entries                                                        |
| `apps/server/src/fork/migrateBotsToThreads.ts`                   | A      | Idempotent DB-receipt migration of legacy bot main threads to pinned folder threads with customInstructions                                  |
| `apps/server/src/fork/threadReports.ts`                          | A      | Universal restart-safe report-back reactor for `notifyOnCompletion` sends/launches with legacy bot-main fallback                             |
| `apps/server/src/mcp/ThreadMetadataMcpService.ts`                | M      | Extends `t3_thread_update` with self-only `set_instructions` and optimistic concurrency checks                                               |
| `apps/server/src/orchestration-v2/RuntimePolicy.ts`              | M      | Passes thread `customInstructions`, version, and `updatedBy` into provider runtime policy                                                    |
| `apps/server/src/orchestration-v2/ThreadLaunchService.ts`        | M      | Threads `customInstructions` and `notifySenderOnCompletion` through `t3_thread_launch`                                                       |
| `apps/server/src/fork/wakeMemory.ts`                             | A      | Remembers what an agent knows of its wake, and the schedule of one that fired                                                                |
| `apps/server/src/orchestration-v2/ProviderTurnStartService.ts`   | M      | Tells a starting turn about the wake its agent may not know                                                                                  |
| `apps/server/src/fork/pullRequestDeployWatch.ts`                 | A      | Resolves t3.json and inline deploy targets, evaluates milestones, and formats deploy wake messages                                           |
| `apps/server/src/mcp/toolkits/pullRequests/handlers.ts`          | M      | Forwards deployTargets on watch_pull_request to PullRequestWatchService                                                                      |
| `apps/server/src/mcp/toolkits/pullRequests/tools.ts`             | M      | Adds deployTargets and extended until modes to watch_pull_request tool schema and description                                                |
| `apps/server/src/orchestration-v2/PullRequestWatchReactor.ts`    | M      | Continues watching merged PRs across deploy target milestones and auto-unwatches when all targets land                                       |
| `apps/server/src/orchestration-v2/RestartBackgroundNote.ts`      | M      | Keeps Stop notice for merged PRs whose stopped watch still had pending deploy targets                                                        |
| `apps/server/src/orchestration-v2/pullRequestWatch.ts`           | M      | Supports all-checks and failure-or-merged watch modes, skipped/neutral counts, and failure-before-cancelled ordering                         |
| `apps/server/src/pullRequest/PullRequestWatchService.ts`         | M      | Validates t3.json/inline deploy targets, verifies provider support, and allows watching already-merged PRs for deploy                        |
| `apps/server/testkit/PullRequestFixtures.ts`                     | M      | Adds supportsDeployTargets and checkDeployTarget stubs to the PullRequestService test fixture                                                |
| `apps/server/src/orchestration-v2/ThreadFind.ts`                 | M      | Find skips a hidden silent wake and indexes a changed-check missed report instead of “(empty response)”                                      |
| `apps/server/src/device/sshDevice.raw.cjs`                       | M      | SSH device script stores hub files under the Microcode state directory                                                                       |
| `apps/server/src/feedback/FeedbackReport.ts`                     | M      | Feedback subjects keep Microcode CLI commands instead of upstream `t3` names                                                                 |

### Web

| Path                                                              | Change | Reason                                                                                         |
| ----------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------- |
| `apps/web/src/components/Sidebar.logic.ts`                        | M      | New thread reuses the current or last-used project instead of opening the picker               |
| `apps/web/src/components/clerk/MobileClientsUserProfilePage.tsx`  | M      | Hide the Live Activities status badge on iOS devices while keeping push and Android            |
| `apps/web/src/shortcuts/chatRouteCommands.ts`                     | M      | New thread reuses the current or last-used project, including from the desktop menu            |
| `apps/web/src/components/chat/ChatComposer.tsx`                   | M      | Live words in the composer, from upstream's unmerged `t3/voice-live-words`; drop when it lands |
| `apps/web/src/index.css`                                          | M      | Live words in the composer; glass blur stays off for battery                                   |
| `apps/web/src/speech/browserVoiceInput.ts`                        | M      | Streams OpenAI dictation; reports the locale for live words (upstream branch)                  |
| `apps/web/src/components/chat/ChatHeader.tsx`                     | M      | Starts a voice call from the header of a thread or draft                                       |
| `apps/web/src/components/chat/ComposerSurface.tsx`                | M      | Start point of the sent-message motion                                                         |
| `apps/web/src/components/chat/TimelineUserMessageRow.tsx`         | M      | Sent-message motion's end point; media-only bubbles get no border; a wake reads as a line      |
| `apps/web/src/components/chat/sendFlight.ts`                      | A      | Moves sent text from the composer into its bubble                                              |
| `apps/web/src/components/chat/useComposerSend.ts`                 | M      | Starts the sent-message motion                                                                 |
| `apps/web/src/themePalette.ts`                                    | M      | Colors for the sent-message motion                                                             |
| `apps/web/src/components/chat/ThreadNow.tsx`                      | M      | Exports its line for the wake line                                                             |
| `apps/web/src/fork/useThreadWake.tsx`                             | A      | The line at the end of a thread that says what its sleeping agent waits for                    |
| `apps/web/src/components/chat/ThreadAutomationsPanel.tsx`         | M      | Leaves out wakes, which the end of the thread shows                                            |
| `apps/web/src/components/sidebar/useUpdateEverything.ts`          | M      | A web page served by an outdated server also looks up the newest release                       |
| `apps/web/src/routes/__root.tsx`                                  | M      | Mounts the Bot instructions dialog                                                             |
| `apps/web/src/components/Sidebar.drag.ts`                         | M      | Drags account for the Working section at the top                                               |
| `apps/web/src/components/sidebar/SidebarListMarkers.tsx`          | M      | Rule between Working and the threads below it                                                  |
| `apps/web/src/fork/ThreadActivityRing.tsx`                        | A      | Moving ring for working and waiting threads                                                    |
| `apps/web/src/fork/threadActivityRing.css`                        | A      | Stepped keyframes for ThreadActivityRing.tsx                                                   |
| `apps/web/src/components/pullRequest/PullRequestActionsMenu.tsx`  | M      | "Merge, bypassing rules…" item                                                                 |
| `apps/web/src/components/pullRequest/PullRequestDetailPanel.tsx`  | M      | Offers and sends the bypass-rules merge                                                        |
| `apps/web/src/components/pullRequest/PullRequestSummaryTab.tsx`   | M      | Checks section uses PullRequestChecksList                                                      |
| `apps/web/src/fork/PullRequestChecksList.tsx`                     | A      | GitHub-style checks: counted, grouped by state, timing, required, log and re-run               |
| `apps/web/src/fork/pullRequestBypassMerge.ts`                     | A      | When to offer an admin merge past branch rules, and its confirmation                           |
| `apps/web/src/components/CommandPalette.tsx`                      | M      | Offers bot creation and visibility settings alongside normal new-thread actions                |
| `apps/web/src/fork/testflightUrl.ts`                              | A      | The TestFlight link without imports, so branding.ts does not load the connection code          |
| `apps/web/src/components/chat/QueuedRunsControl.tsx`              | M      | A queued wake reads as a wake; no link to scheduled tasks                                      |
| `apps/web/src/components/chat/ThreadDetailsPanel.tsx`             | M      | Remove the workspace panel and its automation controls                                         |
| `apps/web/src/components/chat/threadDetailsItems.ts`              | M      | Remove the workspace panel customization list                                                  |
| `apps/web/src/fork/WokeUpRow.tsx`                                 | A      | The line where an agent woke itself, with what it waited for                                   |
| `apps/web/src/routes/_chat.settings.scheduled-tasks.tsx`          | M      | The Scheduled tasks page redirects to Threads settings                                         |
| `apps/web/src/rightPanelStore.ts`                                 | M      | Drops the replies panel that .30 to .32 saved                                                  |
| `apps/web/src/session-logic.ts`                                   | M      | Messages carry their place and source to the timeline                                          |
| `apps/web/src/types.ts`                                           | M      | Messages carry their place and source                                                          |
| `apps/web/src/fork/SidebarAttentionRail.tsx`                      | A      | Collapsible Quiet Rail at the top of the sidebar showing only blocked or stalled threads       |
| `apps/web/src/fork/ThreadInstructionsDialog.tsx`                  | A      | Dialog to view, edit, or clear any thread's standing custom instructions                       |
| `apps/web/src/components/chat/ThreadDetailsPrRow.tsx`             | M      | Shows deploy-watch tooltip and Stop watching button on merged PRs with pending deploy targets  |
| `apps/web/src/components/chat/ThreadDetailsPrRows.tsx`            | M      | Passes pending post-merge deploy target names to ThreadDetailsPrRow                            |
| `apps/web/src/components/chat/WatchedPullRequests.tsx`            | M      | Shows pending post-merge deploy targets on watched merged PR rows                              |
| `apps/web/src/components/pullRequest/ThreadPullRequestsPanel.tsx` | M      | Shows watch signal and Stop watching menu action on merged PRs with active deploy watches      |
| `apps/web/src/appInit.tsx`                                        | M      | Glass blur stays off even when a saved opacity is below 100                                    |
| `apps/web/src/components/chat/TimelineAssistantRows.tsx`          | M      | A changed-check wake with no text shows a missed-report line instead of “(empty response)”     |
| `apps/web/src/AppRoot.tsx`                                        | M      | Mounts the post-update What's new dialog                                                       |
| `apps/web/src/fork/ReleaseChangelogDialog.tsx`                    | A      | Shows the release commit-name bullets once after a web or desktop update                       |
| `apps/web/src/vite-env.d.ts`                                      | M      | Types the build-time MICROCODE_RELEASE_CHANGELOG define                                        |
| `apps/web/src/components/DiffWorkerPoolProvider.tsx`              | M      | Retries a worker theme change that a later syntax palette cancels                              |
| `apps/web/test/browserSetup.ts`                                   | M      | Browser tests start Highlights so custom syntax palettes can resolve                           |

### Shared packages

| Path                                                                     | Change | Reason                                                                                                             |
| ------------------------------------------------------------------------ | ------ | ------------------------------------------------------------------------------------------------------------------ |
| `packages/client-runtime/src/voice-input/stream.ts`                      | M      | Names the cloud provider when opening the voice socket                                                             |
| `packages/contracts/src/environment.ts`                                  | M      | `cloudVoiceStreaming` capability                                                                                   |
| `packages/contracts/src/speech.ts`                                       | M      | Cloud providers that stream, and `cloudProvider` on the voice socket                                               |
| `packages/client-runtime/package.json`                                   | M      | Exports `voice-call`, `state/attention-rail`, `state/bot-mark`, `state/bot-order` and `state/thread-list-refresh`  |
| `packages/client-runtime/src/sendMotion.ts`                              | A      | Shared timing of the sent-message motion                                                                           |
| `packages/contracts/src/orchestrationV2.ts`                              | M      | `bot` flag on a thread group, a bot's open questions and page, and when a thread moved under it                    |
| `packages/contracts/src/scheduledTask.ts`                                | M      | A stored one-time task can carry an agent's wake; the listed schema is frozen                                      |
| `packages/contracts/src/threadWake.ts`                                   | A      | What an agent's wake holds, and the `wake_me` input and result                                                     |
| `packages/shared/src/fork/threadWake.ts`                                 | A      | Which wake a thread shows, what a woken agent waited for, and how a blank wake reply should appear                 |
| `packages/shared/src/t3McpToolPresentation.ts`                           | M      | Names `wake_me` in the work log                                                                                    |
| `packages/client-runtime/src/t3ToolSummary.ts`                           | M      | Names watch triggers and delegated tasks in activity rows                                                          |
| `packages/client-runtime/src/work-log/entryIcon.ts`                      | M      | Distinguishes timed wakes from checks                                                                              |
| `apps/web/src/components/chat/TimelineToolActivityIcon.tsx`              | M      | Renders the timer icon in the web and desktop work log                                                             |
| `apps/mobile/src/features/threads/thread-work-log.tsx`                   | M      | Maps agent and cancellation actions to native symbols                                                              |
| `apps/mobile-nitro/src/features/thread/Timeline.tsx`                     | M      | Shows matching agent, check, timer and stop symbols                                                                |
| `packages/provider-core/src/server/wakeInstructions.ts`                  | A      | Tells every agent to wait, watch and repeat work with `wake_me`                                                    |
| `packages/provider-core/package.json`                                    | M      | Exports botInstructions.ts                                                                                         |
| `packages/provider-core/src/server/ProviderAdapter.ts`                   | M      | The runtime policy says when a thread is a bot's main one; `automatic` on a steer                                  |
| `packages/provider-pi/src/server/adapter.ts`                             | M      | Hands Pi a bot's instructions when it starts                                                                       |
| `packages/provider-pi/src/server/mcpExtensionSource.ts`                  | M      | Adds a bot's instructions to Pi's system prompt                                                                    |
| `packages/client-runtime/src/state/threadStatus.ts`                      | M      | Busy rows no longer step back                                                                                      |
| `packages/client-runtime/src/state/pullRequestRouting.ts`                | M      | Routes the check log and rerun RPCs                                                                                |
| `packages/client-runtime/src/state/pullRequests.ts`                      | M      | Check log and rerun commands                                                                                       |
| `packages/contracts/src/clientRpcPermissions.ts`                         | M      | Rerunning checks needs source control write                                                                        |
| `packages/contracts/src/pullRequest.ts`                                  | M      | Check workflow and timing, bypass-rules merge, check log and rerun capabilities                                    |
| `packages/contracts/src/pullRequestCheckActions.ts`                      | A      | Check log and rerun RPC payloads                                                                                   |
| `packages/contracts/src/rpc.ts`                                          | M      | `pullRequests.checkLogs` and `pullRequests.rerunChecks`                                                            |
| `packages/source-control-core/src/server/PullRequestProvider.ts`         | M      | Bypass-rules merge input and detail flag                                                                           |
| `packages/source-control-github/src/server/GitHubPullRequestApi.ts`      | M      | An admin merge skips the queue and auto-merge, like `gh pr merge --admin`                                          |
| `packages/source-control-github/src/server/GitHubPullRequestProvider.ts` | M      | Passes the bypass-rules merge through                                                                              |
| `packages/source-control-github/src/server/gitHubPullRequestJson.ts`     | M      | Check workflow, timing and run title; viewerCanMergeAsAdmin                                                        |
| `packages/source-control-github/src/server/pullRequestReads.graphql`     | M      | Reads check run titles and viewerCanMergeAsAdmin                                                                   |
| `packages/source-control-github/src/server/pullRequestReads.graphql.ts`  | M      | Regenerated from pullRequestReads.graphql                                                                          |
| `packages/contracts/src/relay.ts`                                        | M      | Adds the endpoint for bots' pushes and `alert` on a published thread                                               |
| `packages/client-runtime/src/state/threadListRefresh.ts`                 | A      | Reconnects and resyncs every thread list, and says when it is done                                                 |
| `packages/provider-opencode/src/server/v2/adapter.ts`                    | M      | Notices leave running work in the foreground; older conversations keep the scheduling text                         |
| `packages/provider-opencode/src/server/adapter.ts`                       | M      | Older conversations keep the scheduling text                                                                       |
| `packages/client-runtime/src/operations/commands.ts`                     | M      | Sends a message as a reply; reacts to a message                                                                    |
| `packages/client-runtime/src/userMessage.ts`                             | M      | A message from another app shows its own words, not the header its bridge gave the bot                             |
| `packages/provider-core/src/server/handoffBudget.ts`                     | M      | Copies the agent never got stay out of its handoff                                                                 |
| `packages/contracts/src/orchestrationV2ShellWire.ts`                     | M      | Preserves the idle-archive flag when compacting thread shells                                                      |
| `packages/client-runtime/src/state/attentionRail.ts`                     | A      | Shared Quiet Rail selector for blocked and stalled items from loaded thread shells                                 |
| `packages/client-runtime/src/state/models.ts`                            | M      | Carries `hasCustomInstructions` boolean on `EnvironmentThreadShell` (full text stays off shell)                    |
| `packages/contracts/src/threadMetadataMcp.ts`                            | M      | Adds `set_instructions`, `instructions`, and optimistic concurrency fields to `t3_thread_update`                   |
| `packages/provider-core/src/server/threadCustomInstructions.ts`          | A      | Formats `<thread_instructions>` block with self-update guidance and tag escaping                                   |
| `packages/contracts/src/pullRequestDeployWatch.ts`                       | A      | Schemas and helpers for generalizable post-merge tag and workflow deploy watch targets                             |
| `packages/contracts/src/threadPullRequest.ts`                            | M      | Extends PullRequestWatchUntil modes and adds optional deployTargets and merge SHA fields on ThreadPullRequestWatch |
| `packages/shared/src/orchestrationV2PendingBackgroundWork.ts`            | M      | Holds threads awaited during failure-or-merged and post-merge deploy watches with deploy target descriptions       |
| `packages/source-control-github/src/server/fork/gitHubDeployMarkers.ts`  | A      | GitHub REST tag and Actions workflow deploy marker checks using commit ancestry with ETag and immutable caching    |
| `packages/shared/src/threadFindText.ts`                                  | M      | Find does not surface “(empty response)” for a hidden silent wake                                                  |
| `packages/shared/src/fork/releaseChangelog.ts`                           | A      | Turns release commit subjects into the short What's new bullets                                                    |
| `packages/client-runtime/src/environmentAccess.ts`                       | M      | Comment names `microcode://app` instead of `t3code://app`                                                          |
| `packages/client-runtime/src/newProvider.ts`                             | M      | Multiple-accounts FAQ opens the fork's docs                                                                        |
| `packages/client-runtime/src/state/server.ts`                            | M      | Troubleshooting URLs rewrite using the fork's docs path                                                            |
| `packages/contracts/package.json`                                        | M      | Exports fork modules `threadWake`, `pullRequestCheckActions` and `pullRequestDeployWatch`                          |
| `packages/contracts/src/server.ts`                                       | M      | Update troubleshooting URLs open the fork's docs                                                                   |
| `packages/provider-cursor/src/server/adapter.ts`                         | M      | Grok sandbox docs open the fork's docs                                                                             |

### Other

| Path                                    | Change | Reason                                                         |
| --------------------------------------- | ------ | -------------------------------------------------------------- |
| `AGENTS.md`                             | M      | Microcode commits directly to main                             |
| `evals/mcp-tool-use/cases/wakes.ndjson` | A      | Cases for repeating work with `wake_me`, after `schedule_task` |

### Desktop

| Path                                                | Change | Reason                                                        |
| --------------------------------------------------- | ------ | ------------------------------------------------------------- |
| `apps/desktop/src/window/DesktopApplicationMenu.ts` | M      | Route the native new-chat accelerator through the renderer    |
| `apps/desktop/src/window/backgroundThrottling.ts`   | M      | Hold the main renderer only while a thread pop-out is visible |

### Docs

| Path                                    | Change | Reason                                                                        |
| --------------------------------------- | ------ | ----------------------------------------------------------------------------- |
| `docs/internals/04_environment-auth.md` | M      | Why `wake_me` checks need full access                                         |
| `docs/internals/06_t3-connect.md`       | M      | Why bots' pushes are decided by the environment and answered through webhooks |
| `docs/internals/10_web-ui.md`           | M      | Pop-out throttling follows visible pop-outs, not merely open ones             |

### Build-time rebrand and checks

| Path                                     | Change | Reason                                                                               |
| ---------------------------------------- | ------ | ------------------------------------------------------------------------------------ |
| `scripts/fork/read-release-changelog.ts` | A      | Reads commit names since the previous Microcode release tag for the What's new popup |
| `scripts/smoke-desktop-app.ts`           | M      | Dismisses What's new before opening the seeded thread in packaged builds             |

### Mobile (Nitro trial)

| Path                                                 | Change | Reason                                                                     |
| ---------------------------------------------------- | ------ | -------------------------------------------------------------------------- |
| `apps/mobile-nitro/src/features/home/HomeScreen.tsx` | M      | Nitro trial: skips the rule below Working, which the shared list now emits |

### Build and release scripts

| Path                                    | Change | Reason                                                            |
| --------------------------------------- | ------ | ----------------------------------------------------------------- |
| `scripts/fixtures/upstream-release.yml` | A      | Discord release test reads the upstream workflow the fork deleted |

<!-- ledger:end -->
