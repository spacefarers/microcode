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
| `apps/mobile-nitro/src/{cloud/config,state/cloud}.ts`                                                                           | M      | Nitro trial: no T3 relay or Clerk instance                                                               |
| `apps/mobile-nitro/src/{features/settings/pairing,navigation/appLinks}.ts`                                                      | M      | Nitro trial: fork schemes and hosted origin                                                              |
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
| `apps/web/src/components/settings/ConnectionsSettings.logic.ts`                                                                 | M      | Comment names `microcode://app` instead of `t3code://app`                                                |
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
| `apps/mobile-nitro/src/features/settings/AboutScreens.tsx`                                                                      | M      | Nitro trial: legal rows link the fork's notice and privacy statement                                     |
| `apps/web/src/components/InstallT3Commands.tsx`                                                                                 | M      | Installer line from the fork's origin; no Windows CLI, so no PowerShell line                             |
| `apps/web/src/components/{HostedEmptyState,auth/ConnectAgentSurface,cloud/ConnectCliAuthSurface,mcp/UseInAnotherAppDialog}.tsx` | M      | Command hints name the fork's CLI                                                                        |
| `apps/web/src/components/settings/{AddEnvironmentDialog,SavedEnvironmentRows}.tsx`                                              | M      | Command hints name the fork's CLI                                                                        |
| `apps/web/src/components/sidebar/updateEverything.logic.ts`                                                                     | M      | Update hint names the fork's CLI                                                                         |
| `apps/mobile/src/features/connection/ConnectionsNewRouteScreen.tsx`                                                             | M      | Pairing hints name the fork's CLI                                                                        |
| `apps/mobile-nitro/src/features/settings/AddEnvironmentScreen.tsx`                                                              | M      | Nitro trial: pairing hint names the fork's CLI                                                           |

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
| `apps/mobile-nitro/src/features/thread/AgentRequestCards.tsx`                          | M      | Feedback card asks to save, not send                                                                                              |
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
| `apps/mobile-nitro/src/features/settings/ServerSettingsScreen.tsx`                     | M      | Nitro trial: feedback settings say reports are saved locally                                                                      |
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
| `apps/web/src/components/chat/{McpAppFrame,ThreadDetailsMachineLoad}.tsx`                                                                                                 | M/D    | Product name from productIdentity                                                                     |
| `apps/web/src/components/mcp/mcpApps.ts`                                                                                                                                  | M      | Connector name in add-connector links from productIdentity                                            |
| `apps/web/src/components/settings/{AcpSessionManagementSection,CodexSetupSection,DiagnosticsSettings,LabsSettingsPanel,ResourceTelemetryDiagnostics,StorageSettings}.tsx` | M      | Product name from productIdentity in settings copy                                                    |
| `apps/web/src/connection/platform.ts`                                                                                                                                     | M      | Product name from productIdentity in the pairing error                                                |
| `apps/mobile/src/features/cloud/ConnectOnboardingRouteScreen.tsx`                                                                                                         | M      | Account name from productIdentity                                                                     |
| `apps/mobile/src/features/settings/{SettingsRouteScreen,ThreadSettingsSections}.tsx`                                                                                      | M      | Product name from productIdentity in settings copy                                                    |
| `apps/mobile/src/state/use-remote-environment-registry.ts`                                                                                                                | M      | Account name from productIdentity                                                                     |
| `apps/mobile/src/widgets/subscriptionUsageSnapshot.ts`                                                                                                                    | M      | Widget text names the product from productIdentity                                                    |
| `apps/mobile/src/widgets/{SubscriptionUsage,SubscriptionUsage.android}.tsx`                                                                                               | M      | Fallback text says T3 Code so the build rebrand names the product (widgets have no imports)           |
| `apps/mobile-nitro/src/features/settings/{ConnectOnboardingScreen,EnvironmentRows,LabsScreen,SettingsScreen}.tsx`                                                         | M      | Nitro trial: product and account names from productIdentity                                           |
| `apps/mobile-nitro/src/{index.tsx,widgets/subscriptionUsageSnapshot.ts}`                                                                                                  | M      | Nitro trial: product name from productIdentity                                                        |
| `apps/web/src/fork/mobileAppStores.ts`                                                                                                                                    | A      | About links TestFlight, the fork's only iPhone channel; no store listings                             |
| `apps/web/src/components/settings/MobileAppSettingsRow.tsx`                                                                                                               | M      | Uses mobileAppStores.ts instead of upstream's App Store and Google Play links                         |
| `apps/web/src/components/settings/BranchNamingSettings.tsx`                                                                                                               | M      | Branch-prefix examples follow the fork's default prefix                                               |
| `apps/{web,mobile,desktop}/src/i18n/translations/*.json`                                                                                                                  | M      | Regenerated for the fork's copy; renamed messages keep their translations                             |

### Theme

| Path                                                                                          | Change | Reason                                                                            |
| --------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------- |
| `packages/shared/src/themes/microcode.ts`                                                     | A      | The Microcode theme (palette, fonts, radius, raised surfaces and shadows)         |
| `packages/shared/src/{themePalettes,mobileTheme}.ts`                                          | M      | Registers the Microcode theme as the default                                      |
| `apps/web/src/microcodeFonts.ts`                                                              | A      | Loads Public Sans and JetBrains Mono for the theme                                |
| `apps/web/src/main.tsx`                                                                       | M      | Imports microcodeFonts                                                            |
| `apps/web/package.json`                                                                       | M      | JetBrains Mono and Public Sans font dependencies                                  |
| `apps/web/src/{appearanceFonts,hooks/useTheme}.ts`                                            | M      | Microcode default theme and its fonts                                             |
| `apps/web/src/components/settings/{ThemeSettings,ThemePreviewCircles,TypographySettings}.tsx` | M      | Settings show the Microcode default theme and fonts                               |
| `apps/web/index.html`                                                                         | M      | Boot palette for the Microcode canvas                                             |
| `apps/desktop/src/window/DesktopWindow.ts`                                                    | M      | Pre-paints the window with the theme canvas; closing it on a Mac hides it         |
| `apps/mobile-nitro/src/state/preferences.logic.ts`                                            | M      | Microcode default theme                                                           |
| `apps/mobile/generated-uniwind-*`                                                             | M      | Generated from the theme registry (vp run generate)                               |
| `apps/mobile/uniwind-types.d.ts`                                                              | M      | Uniwind's theme types list the Microcode themes (regenerated, fork/generated.txt) |
| `packages/terminal-ghostty/src/surface.ts`                                                    | M      | Terminal uses JetBrains Mono first                                                |
| `apps/web/src/components/CommandPaletteThemeItems.tsx`                                        | M      | Command palette lists the Microcode theme first                                   |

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
| `infra/relay/src/agentActivity/FcmDeliveries.ts`          | M      | Android alerts skip silenced threads                                                                         |
| `infra/relay/src/agentActivity/agentActivityAlerts.ts`    | M      | `alert: false` blocks an ordinary alert                                                                      |
| `infra/relay/src/fork/botPushes.ts`                       | A      | Sends a bot's push straight to Apple, once per request and device                                            |
| `infra/relay/src/fork/silencedThreads.ts`                 | A      | Leaves threads published with `alert: false` out of card alerts                                              |
| `infra/relay/src/hooks/HookForwarder.ts`                  | M      | Never holds an answer from a notification for later                                                          |
| `infra/relay/src/http/Api.ts`                             | M      | Exports two error helpers for bots' pushes                                                                   |
| `infra/relay/src/runtime.ts`                              | M      | Serves the endpoint for bots' pushes                                                                         |
| `infra/relay/stories/BotPush.story.ts`                    | A      | Stories for bots' pushes and silenced threads                                                                |

### User docs

| Path           | Change | Reason                                                                                                             |
| -------------- | ------ | ------------------------------------------------------------------------------------------------------------------ |
| `docs/user/**` | A/M    | Rebranded for Microcode: `microcode` CLI, `~/.microcode`, release mirror, no stores or T3 cloud; Settle is Archive |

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
| `**/*.test.{ts,tsx}` | A/M/D  | Upstream tests updated for the fork's identity and defaults |

### Quit shortcut

| Path                                          | Change | Reason                                                                            |
| --------------------------------------------- | ------ | --------------------------------------------------------------------------------- |
| `apps/web/src/components/QuitHoldOverlay.tsx` | M      | Hold mode hint no longer promises a double press, which upstream stopped honoring |

### Archive replaces Settle

| Path                                                                                                                                                                         | Change | Reason                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/server/src/fork/retireThreadArchive.ts`                                                                                                                                | A      | Old clients' and agents' thread Archive becomes Settle; startup moves old archived threads into Archived                                         |
| `apps/server/src/{orchestration-v2/ThreadMessageIntake,server}.ts`                                                                                                           | M      | Routes client archive commands through retireThreadArchive.ts and starts its conversion sweep                                                    |
| `apps/server/src/mcp/toolkits/thread/{handlers,tools}.ts`                                                                                                                    | M      | Agents' archive and unarchive act as settle and unsettle; tool text calls settling Archive; no bot question stamp; bots move threads in one call |
| `apps/server/src/mcp/{WorktreeMcpService,toolkits/attachment/handlers,toolkits/project/tools}.ts`                                                                            | M      | Agent-facing messages use Archive for settling and no longer mention the old thread archive                                                      |
| `apps/server/src/orchestration-v2/{GuestShareDecider,ThreadManagementService}.ts`                                                                                            | M      | Messages no longer describe the old thread archive as a state users can reach                                                                    |
| `apps/server/src/{peer/handoff/ThreadHandoff,scheduledTasks/ScheduledTaskService,storageCleanup,ws}.ts`                                                                      | M      | User-facing messages say archive where they said settle; a moved agent hears which questions to ask and which wake to set again                  |
| `apps/server/stories/ThreadLifecycle.story.ts`                                                                                                                               | M      | Story expects the archive wording of settle blockers                                                                                             |
| `packages/provider-core/src/server/orchestrationInstructions.ts`                                                                                                             | M      | Agents learn that users' Archive is the settle action                                                                                            |
| `packages/contracts/src/orchestratorMcp.ts`                                                                                                                                  | M      | Tool schemas describe settled as Archived and the old archived flag as legacy; groups omit the bot's stamps                                      |
| `evals/mcp-tool-use/cases/{orchestration,projects}.ndjson`                                                                                                                   | M      | Cases for archiving a thread (settle) and a project control case                                                                                 |
| `packages/client-runtime/src/state/{threadListLayout,threadOrder,threadSelection}.ts`                                                                                        | M      | Drag labels read Archive; swipe and bulk actions never fall back to the old thread Archive                                                       |
| `packages/shared/src/projectScriptsCopy.ts`                                                                                                                                  | M      | Script labels say "on archive"                                                                                                                   |
| `apps/web/src/components/{CommandPalette.logic,Sidebar,projectScriptEditor,threadActionMenu.logic}.ts*`                                                                      | M      | Settle reads as Archive; the old thread Archive leaves menus and the palette                                                                     |
| `apps/web/src/components/{chat/ThreadStatusLine,chat/useThreadLifecycle,settings/KeybindingsSettings.logic,settings/ProjectActionsList}.ts*`                                 | M      | Settle reads as Archive                                                                                                                          |
| `apps/web/src/components/sidebar/{SidebarThreadGroup,SidebarThreadRow}.tsx`                                                                                                  | M      | Sidebar settle buttons, badges and group actions read Archive and Unarchive; groups offer Turn into bot; status shows as its icon                |
| `apps/web/src/hooks/{useThreadActionMenu,useThreadActions}.ts`                                                                                                               | M      | Settle toasts and undo read as Archive; the old thread Archive leaves the menus                                                                  |
| `apps/web/src/routes/_chat.settings.archived.tsx`                                                                                                                            | M      | The old Archive settings page redirects to Threads settings                                                                                      |
| `apps/mobile/src/Stack.tsx`                                                                                                                                                  | M      | The old Archive settings link opens Threads settings                                                                                             |
| `apps/mobile/src/features/{home/ThreadUndoNotice.tsx,home/useThreadListActions.ts,issues/IssueRouteScreen.tsx,keyboard/CommandPalette.tsx}`                                  | M      | Settle reads as Archive; the old thread Archive leaves the palette                                                                               |
| `apps/mobile/src/features/pull-requests/{pullRequestAgentTasks,usePullRequestAgentActions}.ts`                                                                               | M      | Linked threads read Archived when settled                                                                                                        |
| `apps/mobile/src/features/settings/{components/AutoSettleDaysField.tsx,components/settings-page-targets.ts,settings-search.ts}`                                              | M      | Auto-archive copy; the old Archive and Scheduled tasks pages are unreachable                                                                     |
| `apps/mobile/src/features/threads/{ThreadArrangementSheet.tsx,ThreadListSelectionBar.tsx,thread-list-items.tsx,threadList.ts}`                                               | M      | Settle reads as Archive; the old thread Archive leaves swipes, menus and bulk actions; groups offer Turn into bot; status shows as its icon      |
| `apps/mobile/src/state/threadOutboxDelivery.ts`                                                                                                                              | M      | Undeliverable-thread toast no longer says to unarchive                                                                                           |
| `apps/mobile-nitro/src/features/home/{ThreadArrangementSheet.tsx,ThreadListParts.tsx,ThreadListRow.tsx,ThreadListSelectionBar.tsx,threadListActions.ts,threadUndoNotice.ts}` | M      | Nitro trial: Settle reads as Archive; the old thread Archive leaves rows, swipes and bulk actions                                                |
| `apps/mobile-nitro/src/features/{issues/IssueScreen.tsx,keyboard/CommandPalette.tsx,settings/ThreadRowsScreen.tsx,thread/useThreadTitleMenu.ts}`                             | M      | Nitro trial: Settle reads as Archive; the old Archive leaves the palette                                                                         |
| `apps/mobile-nitro/src/features/pull-requests/{PullRequestAgentCard.tsx,pullRequestAgent.ts}`                                                                                | M      | Nitro trial: linked threads read Archived when settled                                                                                           |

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
| `apps/mobile/src/features/voice-input/ComposerDictationControl.tsx`                                                                                        | M      | Shows live dictation words above the composer                                              |
| `apps/mobile/src/features/voice-input/VoiceInputProvider.tsx`                                                                                              | M      | Records through the PCM stream when the cloud provider transcribes live                    |
| `apps/mobile/src/features/voice-input/environmentTranscriber.ts`                                                                                           | M      | Optional live transcript before the upload                                                 |
| `apps/mobile/src/features/voice-input/lazyVoiceRecorder.ts`                                                                                                | M      | Adds the `live` recorder kind                                                              |
| `apps/mobile/src/features/voice-input/voiceDestination.ts`                                                                                                 | M      | Opens the live cloud stream for OpenAI dictation on iPhone                                 |
| `apps/mobile/src/fork/liveDictation.ts`                                                                                                                    | A      | iPhone microphone stream for live cloud dictation, with a WAV fallback                     |
| `apps/mobile/package.json`                                                                                                                                 | M      | react-native-webrtc for calls; dev and showcase scripts use the fork's URL schemes         |
| `apps/mobile/src/components/ui/AppSymbol.android.tsx`                                                                                                      | M      | Phone and muted microphone symbols for calls                                               |
| `apps/mobile/src/features/voice-input/GlobalVoiceInputControl.tsx`                                                                                         | M      | Mounts the call bar above every screen                                                     |
| `apps/mobile/src/fork/VoiceCall.tsx`                                                                                                                       | A      | Call menu and call bar for iPhone                                                          |
| `apps/mobile/src/fork/voiceCallSession.ts`                                                                                                                 | A      | iPhone calls over react-native-webrtc and the app audio session                            |
| `apps/mobile/src/components/ui/ListSection.tsx`                                                                                                            | M      | Console section header typography and hairline grouped cards                               |
| `apps/mobile/src/components/ui/Chip.tsx`                                                                                                                   | M      | Hairline architectural filter chips under the Microcode Console theme                      |
| `apps/mobile/src/features/threads/useSendMotion.tsx`                                                                                                       | A      | Floats a sent message from the composer into the thread                                    |
| `apps/mobile/src/features/home/HomeScreen.tsx`                                                                                                             | M      | Shows HomeBots above the thread list; pull to refresh, also when empty                     |
| `apps/mobile/src/fork/HomeBots.tsx`                                                                                                                        | A      | Lists bots and the threads they started, apart from the person's own                       |
| `apps/mobile/src/fork/botThreads.ts`                                                                                                                       | A      | Keeps bots' threads out of the main list                                                   |
| `apps/mobile/src/state/threads.ts`                                                                                                                         | M      | Splits bots' threads from the main list                                                    |
| `apps/mobile/src/fork/useThreadWake.ts`                                                                                                                    | A      | The line at the end of a thread that says what its sleeping agent waits for                |
| `apps/mobile/src/features/settings/environment-maintenance.ts`                                                                                             | M      | Finds the newest release on the fork's mirror; GitHub's pages need a login                 |
| `apps/mobile/src/features/threads/threadGroupActions.ts`                                                                                                   | M      | Changes threads' groups in place, for a bot's instructions and menu                        |
| `apps/mobile/src/fork/BotInstructionsSheet.tsx`                                                                                                            | A      | The Bot instructions sheet, and its item in the thread menu                                |
| `apps/mobile/src/features/threads/thread-list-shelf-anchor.tsx`                                                                                            | M      | Working lists first, so it is not one of the shelves at the bottom                         |
| `apps/mobile/src/features/threads/thread-row-emphasis.ts`                                                                                                  | M      | Busy rows keep full strength                                                               |
| `apps/mobile/src/features/threads/use-thread-list-shelf-preferences.ts`                                                                                    | M      | The Working section starts open                                                            |
| `apps/mobile/src/features/threads/useThreadList.ts`                                                                                                        | M      | Passes where the Working section ends                                                      |
| `apps/mobile/src/fork/ThreadActivityRing.tsx`                                                                                                              | A      | Moving ring for working and waiting threads, and the rule below Working                    |
| `apps/mobile/src/fork/botMenu.ts`                                                                                                                          | A      | A bot's long-press menu with Move up and down, and Turn into bot on a group heading        |
| `apps/mobile/src/fork/BotHighlight.tsx`                                                                                                                    | A      | A bot's question stands out for as long as it waits; its label is left out                 |
| `apps/mobile/modules/microcode-bot-notifications/**`                                                                                                       | A      | Sends answers from a bot's notification without opening the app; clears settled ones       |
| `apps/mobile/plugins/withoutIosPersonalTeamCapabilities.cjs`                                                                                               | M      | Strips the time-sensitive entitlement for personal teams                                   |
| `apps/mobile/src/features/agent-awareness/foregroundNotificationBehavior.ts`                                                                               | M      | Bots' pushes follow their own rules while the app is open                                  |
| `apps/mobile/src/features/agent-awareness/notificationNavigation.ts`                                                                                       | M      | Clears settled pushes; brings back the words of an unsent reply                            |
| `apps/mobile/src/features/agent-awareness/notificationPayload.ts`                                                                                          | M      | Only a tap opens the thread, not a button; a repeated push can be tapped again             |
| `apps/mobile/src/features/settings/SettingsNotificationsRouteScreen.tsx`                                                                                   | M      | Mounts the Bots section; clearer switch copy                                               |
| `apps/mobile/src/fork/BotNotificationSettings.tsx`                                                                                                         | A      | Bots section in Settings > Notifications: who may notify, how far, mute, hidden text       |
| `apps/mobile/src/fork/botNotificationActions.ts`                                                                                                           | A      | A bot's level and mute in its menu, and the permission request                             |
| `apps/mobile/src/fork/botNotificationRuntime.ts`                                                                                                           | A      | Clears settled notifications, restores unsent replies, registers the buttons               |
| `apps/mobile/src/fork/botNotifications.ts`                                                                                                                 | A      | What a bot's push carries, how it shows in the open app, and its buttons                   |
| `apps/mobile/src/fork/botQuestions.ts`                                                                                                                     | A      | Lists a bot's earlier open questions at the end of its conversation, and dismisses them    |
| `apps/mobile/src/fork/DismissBotQuestion.tsx`                                                                                                              | A      | Closes a question from its "Needs you" line                                                |
| `apps/mobile/src/connection/platform.ts`                                                                                                                   | M      | A pull to refresh wakes the connections                                                    |
| `apps/mobile/src/fork/ThreadListRefreshControl.tsx`                                                                                                        | A      | Pull to refresh for bots and threads on iPhone and iPad                                    |
| `apps/mobile/src/features/threads/SecretRequestCard.tsx`                                                                                                   | M      | A bot's open card shows a line here; its form is exported for the end of the conversation  |
| `apps/mobile/src/fork/BotSecretCards.tsx`                                                                                                                  | A      | The forms of a bot's open secret cards at the end of its conversation                      |
| `apps/mobile/src/fork/useOpenSecretCards.ts`                                                                                                               | A      | Which secret cards a bot has open                                                          |
| `apps/mobile/src/fork/BotChat.tsx`                                                                                                                         | A      | Flat bot chat: rows, single status/worker-link line, message source, parent bot link       |
| `apps/mobile/src/fork/botActivity.ts`                                                                                                                      | A      | Which bots show the work behind their messages                                             |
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

### Server

| Path                                                                 | Change | Reason                                                                                                                                       |
| -------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/server/src/environment/ServerEnvironment.ts`                   | M      | Advertises `cloudVoiceStreaming`                                                                                                             |
| `apps/server/src/fork/LiveCloudSpeech.ts`                            | A      | Streams dictation to OpenAI while the person speaks; uploads the recording if that fails                                                     |
| `apps/server/src/fork/upsampleSpeech.ts`                             | A      | 16 kHz dictation audio to the 24 kHz OpenAI's live models read                                                                               |
| `apps/server/src/speech/CloudSpeech.ts`                              | M      | Exposes the saved key and transcript finishing to the fork’s live services                                                                   |
| `apps/server/src/speech/stream.ts`                                   | M      | The voice socket can stream to a cloud provider                                                                                              |
| `apps/server/src/fork/LiveCalls.ts`                                  | A      | Voice calls: GPT-Live sessions, the tools they use on threads, and spoken agent replies                                                      |
| `apps/server/src/fork/liveCallPrompt.ts`                             | A      | Voice and backend instructions and tool definitions for calls                                                                                |
| `apps/server/src/speech/http.ts`                                     | M      | `POST /api/voice/calls`                                                                                                                      |
| `apps/server/src/fork/botCommand.ts`                                 | A      | `microcode bot add` and `remove`, for bridges and scripts                                                                                    |
| `apps/server/src/mcp/McpInvocationContext.ts`                        | M      | Offers the thread group tool to the owner's CLI, which assigns bots with it                                                                  |
| `apps/server/src/mcp/spawnGroup.ts`                                  | M      | What a bot launches joins the bot                                                                                                            |
| `apps/server/src/fork/threadWakes.ts`                                | A      | `wake_me`: agents choose their next wake; the server runs their checks without a model, retries failed wakes and asks for a missing next one |
| `apps/server/src/mcp/toolkits/orchestrator/handlers.ts`              | M      | Handles `wake_me`; a bot cannot stop its own conversation                                                                                    |
| `apps/server/src/mcp/toolkits/orchestrator/tools.ts`                 | M      | Declares `wake_me`; only older conversations are offered the scheduling tools                                                                |
| `apps/server/src/fork/bots.ts`                                       | A      | Tells a bot's main thread it is a bot, wakes it with results and its open threads, saves notes                                               |
| `apps/server/src/fork/codexBotContext.ts`                            | A      | A bot's instructions as Codex context entries under its size limit                                                                           |
| `apps/server/src/mcp/toolkits/project/handlers.ts`                   | M      | A bot hears back from threads it launches without asking to; their brief carries its notes                                                   |
| `apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts`          | M      | Sends a bot its instructions; its question tool holds no turn; older conversations keep their scheduling text                                |
| `apps/server/src/orchestration-v2/runtimeLayer.ts`                   | M      | Adds bots to the runtime policy; runs the scheduler for wakes alone                                                                          |
| `apps/server/src/auth/RpcAuthorization.ts`                           | M      | Read scope for `pullRequests.checkLogs`                                                                                                      |
| `apps/server/src/observability/RpcInstrumentation.ts`                | M      | Traces the check log and rerun RPCs as pull request calls                                                                                    |
| `apps/server/src/pullRequest/PullRequestService.ts`                  | M      | Advertises check logs and reruns; passes the bypass-rules merge and its permission                                                           |
| `apps/server/src/fork/botNotes.ts`                                   | A      | A bot's notes file: given to each thread it launches, filled from their final messages                                                       |
| `apps/server/src/fork/botQuestions.ts`                               | A      | Keeps a bot's questions open until answered, closed or dismissed, and wakes it to ask again, with backoff and a cap                          |
| `apps/server/src/fork/botThreadMoves.ts`                             | A      | One rule files a thread under a bot from any client or tool, and says which bot hears its runs                                               |
| `apps/server/src/fork/agentAlerts.ts`                                | A      | Which threads may alert the phone by themselves: none, unless every thread may notify                                                        |
| `apps/server/src/fork/botNotifications.ts`                           | A      | Reaches the person on their phone for a bot: presence, pushes, pages, answers from a notification                                            |
| `apps/server/src/fork/botNotifyPolicy.ts`                            | A      | Decides who gets told what, and when; no clock, database or network                                                                          |
| `apps/server/src/fork/pageUser.ts`                                   | A      | `page_user`, offered to a bot's own conversation alone                                                                                       |
| `apps/server/src/mcp/McpToolAccess.ts`                               | M      | Accepts the bots-only condition on a tool that acts as its thread                                                                            |
| `apps/server/src/orchestration-v2/ProjectionStore.ts`                | M      | The relay's thread rows say whether a thread is a bot's; no run waits on its secret cards                                                    |
| `apps/server/src/relay/AgentAwarenessRelay.ts`                       | M      | Publishes threads that may not alert with `alert: false`                                                                                     |
| `apps/server/src/scheduledTasks/webhookRoute.ts`                     | M      | Takes answers from bots' notifications                                                                                                       |
| `apps/server/src/fork/closeQuestion.ts`                              | A      | `close_question`, offered to a bot's own conversation alone                                                                                  |
| `apps/server/src/fork/openQuestionsNote.ts`                          | A      | Names a bot's open questions after each message that may answer one                                                                          |
| `apps/server/src/orchestration-v2/ProviderTurnControlService.ts`     | M      | A message steered into a bot's turn names its open questions; marks automatic steers                                                         |
| `apps/server/src/orchestration-v2/ProviderTurnStartService.ts`       | M      | A message to a bot names its open questions                                                                                                  |
| `apps/server/src/fork/serverBrowserProxy.ts`                         | A      | Parses optional `T3CODE_SERVER_BROWSER_PROXY` settings while keeping loopback previews direct                                                |
| `apps/server/src/preview/ServerBrowserContexts.ts`                   | M      | Applies optional server browser proxy, executable override, and desktop-Chrome footprint to headless sessions                                |
| `apps/server/src/fork/serverBrowserFootprint.ts`                     | A      | Aligns `chrome-headless-shell` headers, DOM/navigator footprint, and optional full-Chrome launch with desktop Chrome                         |
| `apps/server/src/fork/botAsksInMessage.ts`                           | A      | Refuses a bot the question tools of Claude and Codex, which hold its turn until the person answers                                           |
| `apps/server/src/fork/botSecretCards.ts`                             | A      | A bot's secret cards stay open without holding its turn, and their answer wakes it                                                           |
| `apps/server/src/fork/secretCardNotes.ts`                            | A      | What `request_secret` tells a bot, without a new status in the tool list                                                                     |
| `apps/server/src/orchestration-v2/ProviderRuntimeRecoveryService.ts` | M      | A restart keeps a bot's secret cards open                                                                                                    |
| `apps/server/src/orchestration-v2/RestartBackgroundNote.ts`          | M      | A bot's open secret card does not stop its cut turn from going on after a restart                                                            |
| `apps/server/src/secrets/SecretRequests.ts`                          | M      | A bot's card can be answered after the run that opened it                                                                                    |
| `apps/server/src/fork/steerMoves.ts`                                 | A      | A steer moves running work to the background or ends a wait; notices do neither                                                              |
| `apps/server/src/peer/PeerForwarding.ts`                             | M      | A steer ends a wait on a thread in a linked environment                                                                                      |
| `apps/server/src/fork/retireAutomations.ts`                          | A      | No scheduled tasks: pauses saved ones, refuses new ones, and drops their tools from each conversation when it is compacted                   |
| `apps/server/src/mcp/McpToolExposure.ts`                             | M      | A search for reminders finds `wake_me`                                                                                                       |
| `apps/server/src/orchestration-v2/ThreadSettlementService.ts`        | M      | Protects scheduled work and sweeps completed, read bot work without running settle hooks                                                     |
| `apps/server/src/provider/CodexDeveloperInstructions.ts`             | M      | Older conversations keep the instructions that name `schedule_task`                                                                          |
| `apps/server/testkit/ScheduledTaskHarness.ts`                        | M      | Can run the wakes-only scheduler                                                                                                             |
| `apps/server/src/fork/botChatEvents.ts`                              | A      | Files what a bot left unsent, and keeps quiet turns from showing as unread                                                                   |
| `apps/server/src/fork/botChatMode.ts`                                | A      | Which bots speak through `bot_send`; a bot switches only when its prompt cache is lost anyway                                                |
| `apps/server/src/fork/botChatNote.ts`                                | A      | What a bot is told beside a message: its id, its reply thread, and what still waits for an answer                                            |
| `apps/server/src/fork/botChatPlaces.ts`                              | A      | Which reply thread an answer, a report, a card or a wake belongs in, read from what is stored                                                |
| `apps/server/src/fork/botChatRecord.ts`                              | A      | Plans and stores posts, edits and copies of messages in a bot's conversation                                                                 |
| `apps/server/src/fork/botChatTools.ts`                               | A      | `bot_send`, `bot_edit`, and `bot_mirror` for bridges from other apps                                                                         |
| `apps/server/src/orchestration-v2/ContextHandoffService.ts`          | M      | Copies the agent never got stay out of its handoff                                                                                           |
| `apps/server/src/orchestration-v2/EventSink.ts`                      | M      | A provider's own copy of a message keeps its edits and place                                                                                 |
| `apps/server/src/orchestration-v2/threadHistoryPaging.ts`            | M      | A bot's labeled answer inside a turn loads with the conversation; its closing word does not count                                            |
| `apps/server/testkit/OrchestratorScenario.ts`                        | M      | Test commands for bot messages name their thread                                                                                             |
| `apps/server/src/fork/botClosingWord.ts`                             | A      | The word a bot ends its turn with is never stored, so no app has to hide it                                                                  |
| `apps/server/src/orchestration-v2/RunExecutionService.ts`            | M      | Drops the word a bot ends its turn with                                                                                                      |
| `apps/server/src/fork/botCreate.ts`                                  | A      | Let the primary bot create an idle bot through the standard launch service                                                                   |
| `apps/server/src/fork/botDirectory.ts`                               | A      | Read current bot responsibilities and assign local work to its owner                                                                         |
| `apps/server/src/fork/idleBotArchive.ts`                             | A      | Checks inactivity, ownership and read results before archiving bot work                                                                      |

### Web

| Path                                                             | Change | Reason                                                                                              |
| ---------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------- |
| `apps/web/src/components/Sidebar.logic.ts`                       | M      | New thread reuses the current or last-used project instead of opening the picker                    |
| `apps/web/src/components/clerk/MobileClientsUserProfilePage.tsx` | M      | Hide the Live Activities status badge on iOS devices while keeping push and Android                 |
| `apps/web/src/shortcuts/chatRouteCommands.ts`                    | M      | New thread reuses the current or last-used project, including from the desktop menu                 |
| `apps/web/src/components/ComposerPromptEditorTiptap.tsx`         | M      | Live words in the composer, from upstream's unmerged `t3/voice-live-words`; drop when it lands      |
| `apps/web/src/components/chat/ChatComposer.tsx`                  | M      | Live words in the composer, from upstream's unmerged `t3/voice-live-words`; drop when it lands      |
| `apps/web/src/components/settings/VoiceSettingsPanel.tsx`        | M      | Streaming switch for OpenAI, and the live words switch (upstream branch)                            |
| `apps/web/src/index.css`                                         | M      | Live words in the composer, from upstream's unmerged `t3/voice-live-words`; drop when it lands      |
| `apps/web/src/speech/browserVoiceInput.ts`                       | M      | Streams OpenAI dictation; reports the locale for live words (upstream branch)                       |
| `apps/web/src/speech/useEnvironmentSpeechInput.ts`               | M      | Live words in the composer, from upstream's unmerged `t3/voice-live-words`; drop when it lands      |
| `apps/web/src/speech/voiceInputSession.ts`                       | M      | Live words in the composer, from upstream's unmerged `t3/voice-live-words`; drop when it lands      |
| `apps/web/src/speech/voiceLivePreview.ts`                        | A      | Live words in the composer, from upstream's unmerged `t3/voice-live-words`; drop when it lands      |
| `apps/web/src/fork/VoiceCall.tsx`                                | A      | Call menu and call bar for web and desktop                                                          |
| `apps/web/src/fork/voiceCallSession.ts`                          | A      | Web and desktop calls over browser WebRTC                                                           |
| `apps/web/src/components/chat/ChatHeader.tsx`                    | M      | Starts a voice call from the header of a thread or draft                                            |
| `apps/web/src/components/AppRouteModal.tsx`                      | M      | Keeps voice controls usable inside Settings and Usage                                               |
| `apps/web/src/routes/_chat.tsx`                                  | M      | Mounts the call bar above every view                                                                |
| `apps/web/src/fork/fnDictation.ts`                               | A      | macOS focused Fn (Globe) dictation shortcut handler and chord guard                                 |
| `apps/web/src/speech/useDictationShortcut.ts`                    | M      | Connects macOS focused Fn dictation events and shortcut label                                       |
| `apps/web/src/components/preview/PreviewChromeRow.tsx`           | M      | Omnibox autocomplete dropdown and leading/trailing address bar slots                                |
| `apps/web/src/components/preview/PreviewMoreMenu.tsx`            | M      | Adds Print, Save page, View source, and Bookmarks & History menu items                              |
| `apps/web/src/components/preview/PreviewView.tsx`                | M      | Wires Site Info, Bookmarks, Downloads, global history, and Chrome parity menu actions               |
| `apps/web/src/fork/BrowserDownloadsPopover.tsx`                  | A      | Live browser downloads progress, cancel, open, and reveal-in-folder popover                         |
| `apps/web/src/fork/BrowserLibraryPopover.tsx`                    | A      | Address bar bookmark star and searchable Bookmarks & Global History popover                         |
| `apps/web/src/fork/BrowserSiteInfoPopover.tsx`                   | A      | Address bar TLS/security indicator and per-origin site permissions / external-app manager           |
| `apps/web/src/fork/browserBookmarksStore.ts`                     | A      | Persistent bookmarks, 2,000-entry global history, and Omnibox suggestion ranker                     |
| `apps/web/src/components/chat/ComposerSurface.tsx`               | M      | Start point of the sent-message motion                                                              |
| `apps/web/src/components/chat/TimelineUserMessageRow.tsx`        | M      | Sent-message motion's end point; media-only bubbles get no border; a wake reads as a line           |
| `apps/web/src/components/chat/sendFlight.ts`                     | A      | Moves sent text from the composer into its bubble                                                   |
| `apps/web/src/components/chat/useComposerSend.ts`                | M      | Starts the sent-message motion                                                                      |
| `apps/web/src/speech/browserPcmCapture.ts`                       | M      | Records from the microphone warmCapture.ts opened                                                   |
| `apps/web/src/themePalette.ts`                                   | M      | Colors for the sent-message motion                                                                  |
| `apps/web/src/components/CommandPaletteThreadActions.tsx`        | M      | Icon for the bot action                                                                             |
| `apps/web/src/contextMenuFallback.ts`                            | M      | Icon for the bot action                                                                             |
| `apps/web/src/fork/SidebarBots.tsx`                              | A      | Lists bots and the threads they started above the user's own threads; drag reorders bots            |
| `apps/web/src/components/chat/ThreadNow.tsx`                     | M      | Exports its line for the wake line                                                                  |
| `apps/web/src/fork/useThreadWake.tsx`                            | A      | The line at the end of a thread that says what its sleeping agent waits for                         |
| `apps/web/src/fork/warmCapture.ts`                               | A      | Opens the microphone and audio engine on the Fn press, and closes them if it was a shortcut         |
| `apps/web/src/components/chat/ThreadAutomationsPanel.tsx`        | M      | Leaves out wakes, which the end of the thread shows                                                 |
| `apps/web/src/components/sidebar/useUpdateEverything.ts`         | M      | A web page served by an outdated server also looks up the newest release                            |
| `apps/web/src/fork/middleClickDictation.ts`                      | A      | The middle mouse button works like Fn for dictation                                                 |
| `apps/web/src/fork/BotInstructionsDialog.tsx`                    | A      | The Bot instructions dialog                                                                         |
| `apps/web/src/routes/__root.tsx`                                 | M      | Mounts the Bot instructions dialog                                                                  |
| `apps/web/src/components/Sidebar.drag.ts`                        | M      | Drags account for the Working section at the top                                                    |
| `apps/web/src/components/sidebar/SidebarListMarkers.tsx`         | M      | Rule between Working and the threads below it                                                       |
| `apps/web/src/fork/ThreadActivityRing.tsx`                       | A      | Moving ring for working and waiting threads                                                         |
| `apps/web/src/fork/threadActivityRing.css`                       | A      | Stepped keyframes for ThreadActivityRing.tsx                                                        |
| `apps/web/src/components/ThreadGroupDialog.tsx`                  | M      | Renaming a bot keeps it a bot, with its instructions                                                |
| `apps/web/src/components/pullRequest/PullRequestActionsMenu.tsx` | M      | "Merge, bypassing rules…" item                                                                      |
| `apps/web/src/components/pullRequest/PullRequestDetailPanel.tsx` | M      | Offers and sends the bypass-rules merge                                                             |
| `apps/web/src/components/pullRequest/PullRequestSummaryTab.tsx`  | M      | Checks section uses PullRequestChecksList                                                           |
| `apps/web/src/fork/PullRequestChecksList.tsx`                    | A      | GitHub-style checks: counted, grouped by state, timing, required, log and re-run                    |
| `apps/web/src/fork/pullRequestBypassMerge.ts`                    | A      | When to offer an admin merge past branch rules, and its confirmation                                |
| `apps/web/src/fork/TurnIntoBotMenuItem.tsx`                      | A      | Turn into bot on a group heading, the reverse of Make a regular group                               |
| `apps/web/src/fork/botMenu.ts`                                   | A      | A bot's right-click menu: rename, instructions, pin, archive, group, delete                         |
| `apps/web/src/components/CommandPalette.tsx`                     | M      | Offers bot creation and visibility settings alongside normal new-thread actions                     |
| `apps/web/src/components/chat/DraftHeroHeadline.tsx`             | M      | A new bot's draft says its first message starts the bot                                             |
| `apps/web/src/lib/draftThreadGroup.ts`                           | M      | A new bot's draft starts the bot even with Thread groups off                                        |
| `apps/web/src/components/chat/TimelineAssistantRows.tsx`         | M      | Shows a bot's highlighted replies through BotHighlight.tsx                                          |
| `apps/web/src/fork/BotHighlight.tsx`                             | A      | A bot's question stands out for as long as it waits; its label is left out                          |
| `apps/web/src/components/sidebar/SidebarThreadUndoNotice.tsx`    | M      | The undo notice names threads moved between bots                                                    |
| `apps/web/src/fork/botThreadMoves.ts`                            | A      | Drops and menu moves of threads under, between and out of bots, with undo                           |
| `apps/web/src/hooks/showThreadUndoNotice.ts`                     | M      | Undo for threads moved between bots                                                                 |
| `apps/web/src/appInit.tsx`                                       | M      | Starts page alerts and presence reports; ends voice when the window closes                          |
| `apps/web/src/components/ThreadNotificationCoordinator.tsx`      | M      | Follows who may notify; alerts for a bot's question                                                 |
| `apps/web/src/components/settings/NotificationSettings.tsx`      | M      | Copy matches bots-only alerts                                                                       |
| `apps/web/src/fork/BotNotificationSettings.tsx`                  | A      | Bot notifications section, and a bot's own level and mute                                           |
| `apps/web/src/fork/BotPageDialog.tsx`                            | A      | A bot's page on the computer, safe against keys typed elsewhere                                     |
| `apps/web/src/fork/BotPageDialogHost.tsx`                        | A      | Queues open pages and sends their answers                                                           |
| `apps/web/src/fork/botAlerts.ts`                                 | A      | Decides which threads may alert, and words a question alert                                         |
| `apps/web/src/fork/botPages.ts`                                  | A      | Lists open pages, silences them, and shows the system notification                                  |
| `apps/web/src/fork/computerPresenceReporter.ts`                  | A      | Tells every connected server when the person last used this computer                                |
| `apps/web/src/fork/endVoiceWhenWindowCloses.ts`                  | A      | A closed Mac window ends calls and dictation, though its page lives on                              |
| `apps/web/src/fork/BotQuestions.tsx`                             | A      | Lists a bot's earlier open questions at the end of its conversation, and dismisses them             |
| `apps/web/src/fork/testflightUrl.ts`                             | A      | The TestFlight link without imports, so branding.ts does not load the connection code               |
| `apps/web/src/components/chat/SecretRequestCard.tsx`             | M      | A bot's open card shows a line here; its form is at the end of the conversation                     |
| `apps/web/src/fork/OpenSecretCards.tsx`                          | A      | The forms of a bot's open secret cards at the end of its conversation                               |
| `apps/web/src/fork/useOpenSecretCards.ts`                        | A      | Which secret cards a bot has open                                                                   |
| `apps/web/src/components/chat/QueuedRunsControl.tsx`             | M      | A queued wake reads as a wake; no link to scheduled tasks                                           |
| `apps/web/src/components/chat/ThreadDetailsPanel.tsx`            | D      | Remove the workspace panel and its automation controls                                              |
| `apps/web/src/components/chat/threadDetailsItems.ts`             | D      | Remove the workspace panel customization list                                                       |
| `apps/web/src/fork/WokeUpRow.tsx`                                | A      | The line where an agent woke itself, with what it waited for                                        |
| `apps/web/src/routes/_chat.settings.scheduled-tasks.tsx`         | M      | The Scheduled tasks page redirects to Threads settings                                              |
| `apps/web/src/components/chat/MessagesTimeline.tsx`              | M      | A bot's conversation folds nothing, since each row was said to somebody                             |
| `apps/web/src/components/chat/ThreadTimeline.tsx`                | M      | Shows a bot's messages without the work behind them, in the conversation or in one reply thread     |
| `apps/web/src/fork/BotChat.tsx`                                  | A      | Flat bot chat: rows, single status/worker-link line, message source, Show activity, parent bot link |
| `apps/web/src/fork/botActivity.ts`                               | A      | Which bots show the work behind their messages                                                      |
| `apps/web/src/rightPanelStore.ts`                                | M      | Drops the replies panel that .30 to .32 saved                                                       |
| `apps/web/src/session-logic.ts`                                  | M      | Messages carry their place and source to the timeline                                               |
| `apps/web/src/types.ts`                                          | M      | Messages carry their place and source                                                               |
| `apps/web/src/components/GitActionsControl.logic.ts`             | M      | Keep shared Git helpers after removing the workspace panel controls                                 |
| `apps/web/src/components/GitActionsControl.tsx`                  | D      | Remove controls and data used only by the workspace panel                                           |
| `apps/web/src/components/ProjectComboboxRow.tsx`                 | D      | Remove the sidebar project switcher                                                                 |
| `apps/web/src/components/ProjectScriptsControl.tsx`              | D      | Remove controls and data used only by the workspace panel                                           |
| `apps/web/src/components/StartTruncatedPath.tsx`                 | D      | Remove controls and data used only by the workspace panel                                           |
| `apps/web/src/components/chat/ChatCanvas.tsx`                    | M      | Remove workspace panel measurements and reserved space                                              |
| `apps/web/src/components/chat/ChatCanvasContext.ts`              | M      | Remove the workspace panel from shared chat layout state                                            |
| `apps/web/src/components/chat/DiffStatLabel.tsx`                 | M      | Remove controls and data used only by the workspace panel                                           |
| `apps/web/src/components/chat/PanelLayoutControls.tsx`           | M      | Remove the workspace panel toggle                                                                   |
| `apps/web/src/components/chat/ThreadDetailsBlocks.tsx`           | D      | Remove controls and data used only by the workspace panel                                           |
| `apps/web/src/components/chat/ThreadDetailsCard.tsx`             | D      | Remove controls and data used only by the workspace panel                                           |
| `apps/web/src/components/chat/ThreadDetailsItemsMenu.tsx`        | D      | Remove controls and data used only by the workspace panel                                           |
| `apps/web/src/components/chat/ThreadDetailsMachineLoad.logic.ts` | D      | Remove controls and data used only by the workspace panel                                           |
| `apps/web/src/components/chat/ThreadDetailsTasks.tsx`            | D      | Remove controls and data used only by the workspace panel                                           |
| `apps/web/src/components/chat/ThreadDetailsUsage.logic.ts`       | D      | Remove controls and data used only by the workspace panel                                           |
| `apps/web/src/components/chat/ThreadDetailsUsage.tsx`            | D      | Remove controls and data used only by the workspace panel                                           |
| `apps/web/src/components/chat/ThreadFindBar.tsx`                 | M      | Size the find bar independently of the removed workspace panel                                      |
| `apps/web/src/components/chat/ThreadRepositorySections.tsx`      | D      | Remove controls and data used only by the workspace panel                                           |
| `apps/web/src/components/chat/canvasStore.ts`                    | M      | Track only the remaining chat and preview surfaces                                                  |
| `apps/web/src/components/chat/chatCanvasLayout.ts`               | M      | Keep the find bar and preview clear of each other                                                   |
| `apps/web/src/components/chat/threadDetailsCardLayout.ts`        | D      | Remove controls and data used only by the workspace panel                                           |
| `apps/web/src/components/chat/useProjectScriptEditing.ts`        | D      | Remove controls and data used only by the workspace panel                                           |
| `apps/web/src/components/chat/useRightPanelActions.ts`           | M      | Keep the regular right panel independent of the removed workspace panel                             |
| `apps/web/src/components/files/BrowserDocumentFrame.tsx`         | M      | Use the shared chat layout without a workspace panel                                                |
| `apps/web/src/components/issue/IssuesPage.tsx`                   | M      | Use the shared chat layout without a workspace panel                                                |
| `apps/web/src/components/pullRequest/PullRequestsPage.tsx`       | M      | Use the shared chat layout without a workspace panel                                                |
| `apps/web/src/components/settings/AppearanceSettingsPanel.tsx`   | M      | Remove workspace panel appearance options                                                           |
| `apps/web/src/components/settings/ThreadDetailsItemsRow.tsx`     | D      | Remove controls and data used only by the workspace panel                                           |
| `apps/web/src/components/sidebar/SidebarEnvironmentFilter.tsx`   | D      | Remove the environment picker specific to the project menu                                          |
| `apps/web/src/components/sidebar/SidebarProjectScopeMenu.tsx`    | D      | Keep all work visible without a sidebar project filter                                              |
| `apps/web/src/components/sidebar/SidebarThreadHeader.tsx`        | M      | Keep the search and new-chat actions without the project menu                                       |
| `apps/web/src/components/ui/popover.tsx`                         | M      | Use the find bar width for its popover                                                              |
| `apps/web/src/components/usage/UsageAccessDialog.tsx`            | M      | Keep usage access on the Usage page after removing the panel                                        |
| `apps/web/src/components/usage/UsageLimitsPooled.tsx`            | M      | Keep pooled usage display helpers private to the Usage page                                         |
| `apps/web/src/fork/primaryBotVisibility.ts`                      | A      | Tracks the environments whose top-level bot is hidden                                               |
| `apps/web/src/projectScripts.ts`                                 | M      | Keep project script shortcuts and settings without the workspace panel                              |
| `apps/web/src/rightPanelLayout.ts`                               | M      | Remove the obsolete workspace panel presentation mode                                               |
| `apps/web/src/sidebarProjectGrouping.ts`                         | M      | Keep project selection internal to repository targeting                                             |
| `apps/web/src/threadRepositoryPinsStore.ts`                      | D      | Remove controls and data used only by the workspace panel                                           |
| `apps/web/src/components/CommandPaletteThreadItems.tsx`          | M      | Exclude hidden top-level bots from command palette thread and message search                        |
| `apps/web/src/components/chat/AssistantCitationSource.tsx`       | M      | Supports whole-message jumps (for open bot questions) without quote matching or toasts              |
| `apps/web/src/components/chat/useAssistantCitationTarget.ts`     | M      | Calls optional `onSettled` callback when a message jump finishes or is dismissed                    |
| `apps/web/src/fork/SidebarAttentionRail.tsx`                     | A      | Collapsible Quiet Rail at the top of the sidebar showing only blocked or stalled threads            |
| `apps/web/src/fork/botMessageJump.ts`                            | A      | In-memory message jump request store feeding bot question jumps into the timeline jump pipeline     |

### Shared packages

| Path                                                                     | Change | Reason                                                                                                            |
| ------------------------------------------------------------------------ | ------ | ----------------------------------------------------------------------------------------------------------------- |
| `packages/client-runtime/src/voice-input/controller.ts`                  | M      | Live words in the composer, from upstream's unmerged `t3/voice-live-words`; drop when it lands                    |
| `packages/client-runtime/src/voice-input/index.ts`                       | M      | Live words in the composer, from upstream's unmerged `t3/voice-live-words`; drop when it lands                    |
| `packages/client-runtime/src/voice-input/preview.ts`                     | A      | Live words in the composer, from upstream's unmerged `t3/voice-live-words`; drop when it lands                    |
| `packages/client-runtime/src/voice-input/stream.ts`                      | M      | Names the cloud provider when opening the voice socket                                                            |
| `packages/contracts/src/environment.ts`                                  | M      | `cloudVoiceStreaming` capability                                                                                  |
| `packages/contracts/src/speech.ts`                                       | M      | Cloud providers that stream, and `cloudProvider` on the voice socket                                              |
| `packages/client-runtime/README.md`                                      | M      | Lists `voice-call`                                                                                                |
| `packages/client-runtime/package.json`                                   | M      | Exports `voice-call`, `state/attention-rail`, `state/bot-mark`, `state/bot-order` and `state/thread-list-refresh` |
| `packages/client-runtime/src/voice-call/controller.ts`                   | A      | Shared call controller                                                                                            |
| `packages/client-runtime/src/voice-call/index.ts`                        | A      | Shared call controller                                                                                            |
| `packages/client-runtime/src/voice-input/environment.ts`                 | M      | Request that answers a call offer                                                                                 |
| `packages/contracts/src/ipc.ts`                                          | M      | macOS Fn dictation IPC event and Chrome parity browser IPC contracts                                              |
| `packages/client-runtime/src/sendMotion.ts`                              | A      | Shared timing of the sent-message motion                                                                          |
| `packages/client-runtime/src/state/threadGroups.ts`                      | M      | Group pickers leave out bots                                                                                      |
| `packages/client-runtime/src/state/threadShell.ts`                       | M      | Bots stay grouped while Thread groups is off                                                                      |
| `packages/contracts/src/orchestrationV2.ts`                              | M      | `bot` flag on a thread group, a bot's open questions and page, and when a thread moved under it                   |
| `packages/shared/src/fork/threadBots.ts`                                 | A      | What a bot is, bot ordering, worker parent-bot lookup, and server-owned stamps                                    |
| `packages/contracts/src/index.ts`                                        | M      | Exports threadWake.ts                                                                                             |
| `packages/contracts/src/scheduledTask.ts`                                | M      | A stored one-time task can carry an agent's wake; the listed schema is frozen                                     |
| `packages/contracts/src/threadWake.ts`                                   | A      | What an agent's wake holds, and the `wake_me` input and result                                                    |
| `packages/shared/src/fork/threadWake.ts`                                 | A      | Which wake a thread shows, and what a woken agent waited for, for every client                                    |
| `packages/shared/src/t3McpToolPresentation.ts`                           | M      | Names `wake_me` in the work log                                                                                   |
| `packages/provider-core/src/server/wakeInstructions.ts`                  | A      | Tells every agent to wait, watch and repeat work with `wake_me`                                                   |
| `packages/provider-core/package.json`                                    | M      | Exports botInstructions.ts                                                                                        |
| `packages/provider-core/src/server/ProviderAdapter.ts`                   | M      | The runtime policy says when a thread is a bot's main one; `automatic` on a steer                                 |
| `packages/provider-core/src/server/botInstructions.ts`                   | A      | What every bot is told: delegate, and keep its own thread small                                                   |
| `packages/provider-pi/src/server/adapter.ts`                             | M      | Hands Pi a bot's instructions when it starts                                                                      |
| `packages/provider-pi/src/server/mcpExtensionSource.ts`                  | M      | Adds a bot's instructions to Pi's system prompt                                                                   |
| `packages/client-runtime/src/state/threadStatus.ts`                      | M      | Busy rows no longer step back                                                                                     |
| `packages/client-runtime/src/state/pullRequestRouting.ts`                | M      | Routes the check log and rerun RPCs                                                                               |
| `packages/client-runtime/src/state/pullRequests.ts`                      | M      | Check log and rerun commands                                                                                      |
| `packages/contracts/src/clientRpcPermissions.ts`                         | M      | Rerunning checks needs source control write                                                                       |
| `packages/contracts/src/pullRequest.ts`                                  | M      | Check workflow and timing, bypass-rules merge, check log and rerun capabilities                                   |
| `packages/contracts/src/pullRequestCheckActions.ts`                      | A      | Check log and rerun RPC payloads                                                                                  |
| `packages/contracts/src/rpc.ts`                                          | M      | `pullRequests.checkLogs` and `pullRequests.rerunChecks`                                                           |
| `packages/source-control-core/src/server/PullRequestProvider.ts`         | M      | Bypass-rules merge input and detail flag                                                                          |
| `packages/source-control-github/src/server/GitHubPullRequestApi.ts`      | M      | An admin merge skips the queue and auto-merge, like `gh pr merge --admin`                                         |
| `packages/source-control-github/src/server/GitHubPullRequestProvider.ts` | M      | Passes the bypass-rules merge through                                                                             |
| `packages/source-control-github/src/server/gitHubPullRequestJson.ts`     | M      | Check workflow, timing and run title; viewerCanMergeAsAdmin                                                       |
| `packages/source-control-github/src/server/pullRequestReads.graphql`     | M      | Reads check run titles and viewerCanMergeAsAdmin                                                                  |
| `packages/source-control-github/src/server/pullRequestReads.graphql.ts`  | M      | Regenerated from pullRequestReads.graphql                                                                         |
| `packages/client-runtime/src/threadGroupEditor.ts`                       | M      | Editing a bot's group keeps it a bot, with its instructions                                                       |
| `packages/shared/src/fork/botHighlight.ts`                               | A      | Reads a bot reply's Result: or Question: label and what it asks, for web and mobile                               |
| `packages/client-runtime/src/state/botOrder.ts`                          | A      | Where the person placed each bot, and the keys a move writes                                                      |
| `packages/client-runtime/src/state/botMark.ts`                           | A      | Bot row marks, active-turn status labels, and waiting worker thread title helpers                                 |
| `packages/shared/src/fork/botMoves.ts`                                   | A      | Which threads may move under which bot, for web and mobile                                                        |
| `packages/contracts/src/botNotifications.ts`                             | A      | Settings, page, question, presence, `page_user` and `close_question` schemas for bots                             |
| `packages/contracts/src/relay.ts`                                        | M      | Adds the endpoint for bots' pushes and `alert` on a published thread                                              |
| `packages/contracts/src/relayBots.ts`                                    | A      | The relay's endpoint for bots' pushes                                                                             |
| `packages/shared/src/fork/botPush.ts`                                    | A      | What server and phone agree on about a bot's push; levels and mutes                                               |
| `packages/client-runtime/src/state/threadListRefresh.ts`                 | A      | Reconnects and resyncs every thread list, and says when it is done                                                |
| `packages/client-runtime/src/state/botSecretCard.ts`                     | A      | A bot's open secret cards as items web and mobile can show and answer                                             |
| `packages/provider-opencode/src/server/v2/adapter.ts`                    | M      | Notices leave running work in the foreground; older conversations keep the scheduling text                        |
| `packages/provider-opencode/src/server/adapter.ts`                       | M      | Older conversations keep the scheduling text                                                                      |
| `packages/client-runtime/src/operations/commands.ts`                     | M      | Sends a message as a reply; reacts to a message                                                                   |
| `packages/client-runtime/src/state/threadCommands.ts`                    | M      | Sends a message as a reply; reacts to a message                                                                   |
| `packages/client-runtime/src/userMessage.ts`                             | M      | A message from another app shows its own words, not the header its bridge gave the bot                            |
| `packages/contracts/src/botChat.ts`                                      | A      | What a message in a bot's conversation carries, and the inputs of the bot chat tools                              |
| `packages/provider-core/src/server/handoffBudget.ts`                     | M      | Copies the agent never got stay out of its handoff                                                                |
| `packages/shared/src/fork/botChat.ts`                                    | A      | Bot messages, replies, compaction dividers, and single-mark active-turn/worker status                             |
| `packages/client-runtime/src/state/threadList.ts`                        | M      | Show working bot threads first, including pinned and snoozed work                                                 |
| `packages/shared/src/keybindings.ts`                                     | M      | Remove the workspace panel shortcut and retain the standard new-chat command                                      |
| `packages/shared/src/usageLimits.ts`                                     | M      | Keep the shared usage calculation internal after removing the panel                                               |
| `packages/contracts/src/orchestrationV2ShellWire.ts`                     | M      | Preserves the idle-archive flag when compacting thread shells                                                     |
| `packages/client-runtime/src/state/server.ts`                            | M      | Expose `hidePrimaryBotAtom` from per-environment server settings                                                  |
| `packages/client-runtime/src/state/attentionRail.ts`                     | A      | Shared Quiet Rail selector for blocked and stalled items from loaded thread shells                                |
| `packages/shared/src/fork/botQuestions.ts`                               | A      | Shared turn-aware filter hiding earlier open bot questions while a user reply turn is unfinished                  |

### Other

| Path                                    | Change | Reason                                                                                   |
| --------------------------------------- | ------ | ---------------------------------------------------------------------------------------- |
| `AGENTS.md`                             | M      | Microcode commits directly to main                                                       |
| `evals/mcp-tool-use/cases/bots.ndjson`  | A      | Cases for bots: follow-ups reuse a thread, briefs hand over what the bot knows           |
| `evals/mcp-tool-use/run.ts`             | M      | Cases can run as a bot's main thread; skips cases that need the retired scheduling tools |
| `evals/mcp-tool-use/cases/wakes.ndjson` | A      | Cases for repeating work with `wake_me`, after `schedule_task`                           |

### Desktop

| Path                                                | Change | Reason                                                                                      |
| --------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------- |
| `apps/desktop/src/fork/MacFnKeyWatcher.ts`          | A      | macOS CoreGraphics Fn (Globe) key watcher gated on window focus                             |
| `apps/desktop/src/ipc/channels.ts`                  | M      | IPC channels for macOS Fn dictation and Chrome parity browser actions                       |
| `apps/desktop/src/ipc/methods/clientSettings.ts`    | M      | Propagates `voiceFnShortcutEnabled` changes to the Fn key watcher                           |
| `apps/desktop/src/preload.ts`                       | M      | Exposes `onFnDictationKey` and Chrome parity preview bridge methods                         |
| `apps/desktop/src/app/DesktopClerk.ts`              | M      | Routes http(s) launch args on Linux/Windows second-instance invocations                     |
| `apps/desktop/src/electron/ElectronShell.ts`        | M      | Escapes macOS default-browser self-loop when opening http(s) links externally               |
| `apps/desktop/src/fork/chromeParityDownloads.ts`    | A      | Live desktop preview download tracker with cancel, open, and reveal-in-folder actions       |
| `apps/desktop/src/fork/chromeParityPopups.ts`       | A      | Hardened OAuth popups (origin title, nested popups, shortcuts), window.prompt, save, source |
| `apps/desktop/src/fork/chromeParitySession.ts`      | A      | Desktop HTTP Basic/Proxy auth, mTLS client-cert picker, display-capture picker, modal UI    |
| `apps/desktop/src/fork/chromeParityStore.ts`        | A      | Chrome Client Hints, CDP UA metadata, Okta loopback bypass list, persisted site permissions |
| `apps/desktop/src/fork/externalBrowser.ts`          | A      | Launches an installed real external browser when Microcode is the OS default browser        |
| `apps/desktop/src/ipc/methods/preview.ts`           | M      | Exposes Print, Save Page, View Source, Site Permissions, and Downloads over desktop IPC     |
| `apps/desktop/src/preview/BrowserSession.ts`        | M      | Chrome brand hints, persistent permissions, external-protocol allowlist, HTTP auth & mTLS   |
| `apps/desktop/src/preview/GuestProtocol.ts`         | M      | Adds synchronous `window.prompt()` guest IPC channel                                        |
| `apps/desktop/src/preview/LoopbackTunnel.ts`        | M      | Keeps local Okta Verify / FastPass loopback authenticator ports direct across remote tabs   |
| `apps/desktop/src/preview/Manager.ts`               | M      | About:blank OAuth popups, CDP Chrome UA metadata, prompt(), shortcuts, print/save/downloads |
| `apps/desktop/src/preview/PageWorld.ts`             | M      | Installs page-world `window.prompt()` shim in preview tabs and popups                       |
| `apps/desktop/src/preview/PageWorldBridge.ts`       | M      | Bridges `window.prompt()` over synchronous preload IPC                                      |
| `apps/desktop/src/preview/PasskeyBackend.ts`        | M      | Carries `topFrameOrigin` on passkey ceremony context for SSO iframe WebAuthn                |
| `apps/desktop/src/preview/PasskeyBackendMac.ts`     | M      | Passes distinct `topFrameOrigin` to native macOS passkey ceremonies                         |
| `apps/desktop/src/preview/Passkeys.ts`              | M      | Enables macOS passkey bridge in SSO subframes and OAuth popup windows                       |
| `apps/desktop/src/fork/computerPresence.ts`         | A      | Samples when the person last used this computer, in any app                                 |
| `apps/desktop/src/fork/hideOnClose.ts`              | A      | Closing the Mac window hides it, so presence and page alerts go on                          |
| `apps/desktop/src/ipc/DesktopIpcHandlers.ts`        | M      | Installs the presence sampler                                                               |
| `apps/desktop/src/fork/capturingTabs.ts`            | A      | Remembers which browser tabs may use the camera, microphone or screen                       |
| `apps/desktop/src/window/DesktopApplicationMenu.ts` | M      | Route the native new-chat accelerator through the renderer                                  |

### Docs

| Path                                    | Change | Reason                                                                        |
| --------------------------------------- | ------ | ----------------------------------------------------------------------------- |
| `docs/internals/04_environment-auth.md` | M      | Why `wake_me` checks need full access                                         |
| `docs/internals/06_t3-connect.md`       | M      | Why bots' pushes are decided by the environment and answered through webhooks |

### Mobile (Nitro trial)

| Path                                                                    | Change | Reason                                                                     |
| ----------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------- |
| `apps/mobile-nitro/src/features/settings/environmentUpdate.ts`          | M      | Nitro trial: finds the newest release on the fork's mirror                 |
| `apps/mobile-nitro/src/features/home/HomeScreen.tsx`                    | M      | Nitro trial: Working section lists first; pull to refresh                  |
| `apps/mobile-nitro/src/connection/platform.ts`                          | M      | Nitro trial: a pull to refresh wakes the connections                       |
| `apps/mobile-nitro/src/fork/threadListRefresh.ts`                       | A      | Nitro trial: pull to refresh for the thread list                           |
| `apps/mobile-nitro/ios/T3Intents/T3AppShortcuts.swift`                  | M      | Nitro trial: no Run Task shortcut                                          |
| `apps/mobile-nitro/src/features/intents/intentsRuntime.ts`              | M      | Nitro trial: offers iOS no scheduled tasks                                 |
| `apps/mobile-nitro/src/features/thread/QueueSheet.tsx`                  | M      | Nitro trial: a queued wake reads as a wake                                 |
| `apps/mobile-nitro/src/features/thread/Timeline.tsx`                    | M      | Shows wakes and compaction commands as dividers                            |
| `apps/mobile-nitro/src/features/thread/ThreadScreen.tsx`                | M      | Native bot chat, flat work list, and animated compaction                   |
| `apps/mobile-nitro/src/state/threads.ts`                                | M      | Track environments whose top-level bot is hidden from the UI               |
| `apps/mobile-nitro/src/fork/foregroundInterval.ts`                      | A      | Nitro trial: AppState-aware foreground interval helper                     |
| `apps/mobile-nitro/src/fork/foregroundTimers.ts`                        | A      | Nitro trial: pure foreground interval scheduler backing foregroundInterval |
| `apps/mobile-nitro/src/features/pull-requests/PullRequestScreen.tsx`    | M      | Nitro trial: pause PR check polling while backgrounded                     |
| `apps/mobile-nitro/src/features/pull-requests/guide/useReviewGuide.ts`  | M      | Nitro trial: pause 5s review-guide polling while backgrounded              |
| `apps/mobile-nitro/src/features/settings/ScheduledTasksScreen.tsx`      | M      | Nitro trial: pause 60s scheduled-tasks clock while backgrounded            |
| `apps/mobile-nitro/src/features/settings/VoiceScreens.tsx`              | M      | Nitro trial: pause 1s speech-model download polling while backgrounded     |
| `apps/mobile-nitro/ios/ReactNitro/Info.plist`                           | M      | Nitro trial: remove `NSSupportsLiveActivities*` keys                       |
| `apps/mobile-nitro/ios/ReactNitroWidgets/ReactNitroWidgetsBundle.swift` | M      | Nitro trial: unregister `AgentActivityLiveActivity`, keep widgets          |
| `apps/mobile-nitro/src/features/notifications/pushRegistration.ts`      | M      | Nitro trial: disable iOS Live Activity arming/registration, keep widget    |
| `apps/mobile-nitro/src/features/settings/NotificationsScreen.tsx`       | M      | Nitro trial: hide Live Activity controls on iOS, keep Android              |

### Build-time rebrand and checks

| Path                         | Change | Reason                   |
| ---------------------------- | ------ | ------------------------ |
| `scripts/fork/page-sound.ts` | A      | Generates the page sound |

<!-- ledger:end -->
