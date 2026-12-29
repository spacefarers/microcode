# Install Microcode

Microcode runs coding agents on your computer (or server) and lets you control them from the desktop app, web app, or mobile app. Install Microcode on the machine where your agents will run first.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch Microcode first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.

## Command line

Install the `microcode` command to `~/.local/bin`:

```bash
# macOS / Linux
curl -fsSL https://app.microcode.yangm.tech/install.sh | sh
```

<!-- microcode: CLI builds exist for Linux (x64, arm64) and Apple Silicon macOS only; no Windows installer or npm package. -->

Set `T3CODE_VERSION=<version>` to pin a version, for example `curl -fsSL https://app.microcode.yangm.tech/install.sh | T3CODE_VERSION=0.1.17-microcode.1 sh`. Release archives come from `https://app.microcode.yangm.tech/releases/v<version>/`; set `T3CODE_RELEASE_BASE_URL` to use another mirror. Microcode has no Windows CLI build and no npm package; on Windows, use WSL.

| Task                          | Command                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------ |
| Start server and open web app | `microcode` (or `microcode ./my-project`)                                      |
| Start server without browser  | `microcode serve`                                                              |
| Set up remote access          | `microcode up` ([Remote access](./remote-access.md))                           |
| Run in the background         | `microcode service install` ([Background service](./background-service.md))    |
| Update                        | `microcode update <version>` ([Updating](./updating.md))                       |
| Reclaim database space        | `microcode doctor` ([Details](./background-service.md#reclaim-database-space)) |
| Uninstall                     | `microcode uninstall`                                                          |

If `microcode` reports a server is already running, connect with `microcode pair` or pass a separate `--base-dir`. Run `microcode --help` for all commands.

### Intel Macs

There is no standalone `microcode` binary for Intel Macs—build a server from source with `vp` ([development runbook](../operations/00_development.md#first-checkout)):

```bash
git clone https://github.com/spacefarers/microcode
cd microcode && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
```

## Desktop app

<!-- microcode: the fork publishes only a Linux x64 build and is in no package manager. -->

Each release publishes a Linux x64 desktop app at `https://app.microcode.yangm.tech/releases/v<version>/` and on the [GitHub release](https://github.com/spacefarers/microcode/releases) (the repository is private, so the GitHub page needs access). There are no macOS or Windows installers and no package manager listings; build those [from source](../operations/00_development.md#first-checkout).

- **Linux AppImage**: Make the file executable and run it directly (`chmod +x ./Microcode-*.AppImage && ./Microcode-*.AppImage`).
- **Updates**: The desktop app does not update itself yet. Download the new release and replace the AppImage.

### The `microcode` command

The desktop app bundles `microcode` and sets it up on first launch (manage anytime under **Settings → About**). Use **Add to PATH** if needed, then open a new terminal.

- **Open a folder in the running desktop app**: Run `microcode app` (or `microcode app ../my-project`) from a terminal, or drag folders from your file manager onto the desktop sidebar.

### Windows Subsystem for Linux

Select a WSL distro in **Settings → Sharing & access** to run agents and projects inside WSL (install provider CLIs inside that distro). Microcode manages its own server runtime inside WSL automatically. With **WSL only** on, the `microcode` command installs inside that distro, where it uses the same server and data as the app.

## Mobile app

<!-- microcode: no store listings; the iPhone app ships through TestFlight. -->

Microcode is not in the App Store or Google Play. The iPhone app ships through TestFlight to invited testers: install the [TestFlight](https://apps.apple.com/app/testflight/id899247664) app, open your invite, then install Microcode. See [Getting started](../../MICROCODE.md#getting-started) for the steps. There is no Android build. The mobile app connects to a server on another machine via [remote access](./remote-access.md).

- If the mobile app crashes on launch, open **Settings → Diagnostics** on the next launch to copy recent startup crash reports.

## Providers

Open **Settings → Providers**, select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**. The mobile app lists each account once for all your environments: tap one, then an environment, to turn it on, sign in, or change its settings and environment variables. **Add provider** adds another account or provider to the environments you choose. If Codex, Claude or Antigravity is missing on an environment, you can install it there as you sign in. The same page updates a provider that is behind, or shows the command to run when Microcode can't update that installation.

| Provider           | Install and authenticate                                                                                                                | Guide                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**          | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**         | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Grok Build**     | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](./providers-grok.md)         |
| **Antigravity**    | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **OpenCode**       | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**           | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **Pi**             | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**      | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**             | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **GitHub Copilot** | Install the [Copilot CLI](./providers-copilot.md) (`npm install -g @github/copilot`), then sign in from the Welcome page or Settings.   | [GitHub Copilot](./providers-copilot.md)  |
| **ACP Registry**   | Add other agents in **Settings → Providers → Add provider → More agents**.                                                              | [ACP](./providers-acp.md)                 |

- **Command**: If a CLI isn't on the server's `PATH` (common with version managers), set **Command** in the provider's settings.
- **Updates**: Select an outdated provider and click **Update** (supports Homebrew, mise `latest`, npm/pnpm/Yarn/Bun/Volta/Vite+, or the CLI's own updater; update Nix, Chocolatey, or pinned mise installs manually).
- **Multiple instances**: Add extra provider instances for separate accounts, API keys, or custom endpoints (mark secret env vars as sensitive).

### Provider check timeouts

If a working CLI times out during Microcode's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or systemd override / `service.env`) and restart:

```bash
T3CODE_CODEX_PROBE_TIMEOUT_MS=60000 T3CODE_CLAUDE_PROBE_TIMEOUT_MS=60000 microcode serve
```

| Provider     | Environment variable                   |
| ------------ | -------------------------------------- |
| Codex        | `T3CODE_CODEX_PROBE_TIMEOUT_MS`        |
| Claude       | `T3CODE_CLAUDE_PROBE_TIMEOUT_MS`       |
| Grok Build   | `T3CODE_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity  | `T3CODE_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro         | `T3CODE_KIRO_PROBE_TIMEOUT_MS`         |
| fx           | `T3CODE_FX_PROBE_TIMEOUT_MS`           |
| Pi           | `T3CODE_PI_PROBE_TIMEOUT_MS`           |
| Muse Code    | `T3CODE_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode     | `T3CODE_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry | `T3CODE_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

## Next steps

- [User guide index](./README.md): overview of how Microcode works.
- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Updating Microcode](./updating.md): keep apps, servers, and providers up to date.
