# FAQ

## Is Microcode a harness?

No. A harness turns an LLM into an agent (tools, execution loop, and results)—like Claude Code's Agent SDK or Codex App Server. Microcode drives those harnesses through one fast interface; it does not work without at least one installed agent.

Bring your own: Claude Code, Codex, Grok Build, OpenCode, Google Antigravity, Kiro, Pi, Muse Code, fx, or any [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers). (Longer read: [What is a harness?](https://t3.gg/blog/post/what-is-a-harness))

## Why use Microcode instead of Claude Code or the Codex app?

- **Bring your own subscription**: Use Claude, Codex, and every other agent you already have installed in one place.
- **Remote-first**: Run `microcode up` on any box and drive it from anywhere.
- **Native mobile app**: Approve steps, review PRs, and steer threads from your iPhone.
- **Open source (MIT)**: Fork the source code under your own branding if you ever want something different.

## Can I use Microcode with my Claude Code subscription?

Yes.

## How much does Microcode cost?

Nothing. You pay your own model/agent providers. Microcode Connect runs on a relay you host, which allows 3 connected host machines per account by default (phones and browsers don't count). You can also use LAN/Tailscale.

## Can I fork or redistribute Microcode?

Yes, for the source code. Microcode is itself an unofficial fork of T3 Code; not affiliated with T3 Tools, Inc. The [MIT License](../../LICENSE) covers source code only—not T3 Code's trademarks, name, wordmark, logos, or icons. Any public fork or build must use its own branding and clearly state that it is unofficial and not affiliated with T3 Tools, Inc. See [TRADEMARK.md](../../TRADEMARK.md).

## Can I connect more than 3 machines with Microcode Connect?

Yes. The relay's operator can raise an account's limit. See [More machines](./remote-access.md#more-machines).

## Why is my Claude 5-hour limit draining so fast?

Since v0.1.7, Claude in Microcode drains your 5-hour limit at the same rate as Claude Code directly (an earlier Anthropic Agent SDK discrepancy has been resolved). If you still see it, [update Microcode](./updating.md) on the machine running your agents.

## How do I use Microcode remotely?

Your agents run wherever the Microcode server runs (desktop, server, or VPS). Run `microcode up` on that machine and connect via Microcode Connect, LAN, Tailscale, or [app.microcode.yangm.tech](https://app.microcode.yangm.tech). See [Remote access](./remote-access.md).

## How do I use Microcode on my phone?

Install the iPhone app from TestFlight if you were invited, or sideload it with AltStore or SideStore ([Getting started](../../MICROCODE.md#getting-started)) and connect it to your computer with Microcode Connect or a pairing link. There is no Android build. The phone is a remote control—your host computer runs the agents and must stay on. See [Mobile app](./install.md#mobile-app) and [Remote access](./remote-access.md).

## Why does Microcode Connect keep disconnecting?

Open **Settings → Environments**, select the machine, and choose **Details**—the first failed check identifies the cause. See [Microcode Connect troubleshooting](./t3-connect-troubleshooting.md). Tailscale also works great as a direct fallback.

## Will I get banned for using my subscription?

No. Microcode stays within the TOS of Claude Code, Codex, Google Antigravity, Grok Build, and official ACP bindings.

## Can I add a bunch of accounts for one provider?

Microcode intentionally does not include an automatic multi-account switcher to avoid risking provider TOS bans. Adding a separate work/personal account is supported ([Codex](./providers-codex.md#use-multiple-accounts), [Claude](./providers-claude.md#multiple-accounts-and-presets)). For larger pools managed externally (e.g. via [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)), Microcode can display pooled limits under Usage ([Connect a hub](./usage.md#connect-a-cliproxyapi-hub)).

## Can I use an API key or OpenRouter instead of a subscription?

Yes. Add another provider instance in **Settings → Providers** with its own environment variables and endpoint (your subscription setup stays untouched). See [OpenRouter for Claude](./providers-claude.md#openrouter-and-local-routers) and [Providers](./install.md#providers).

## Does Microcode support local models?

No. Microcode focuses on frontier coding agents.

## Does my code go to Microcode servers?

<!-- microcode: the fork's relay is self-hosted and it sends no telemetry. -->

No. Code and prompts go directly from your machine to your chosen provider. With Microcode Connect, traffic travels over a Cloudflare tunnel (`cloudflared` on your machine); the relay you deploy coordinates the link without proxying your HTTP/WebSocket sessions.

Microcode sends no product usage events, crash reports or connection traces, and no setting turns them on. See [Telemetry and diagnostics](./telemetry.md).

## Worktrees are eating my disk. How do I clean them up?

Enable automatic cleanup or run **Delete now** in **Settings → Worktrees → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Is there voice input?

Yes—on-device speech on iOS, Android, and macOS 26+ desktop, or via a paired environment on web/desktop/mobile. See [Voice input](./voice-input.md).

## Does it work on Windows, Mac, and Linux?

The server and CLI run on Linux (x64, arm64) and Apple Silicon macOS, and Microcode publishes a Linux desktop app. On Windows, run the CLI inside WSL. Other desktop builds and Intel Macs need a build from source. See [Install](./install.md).

## Why is my provider not showing up?

Usually the provider CLI is not installed, not signed in, or not on the `PATH` of the **server machine** (especially with version managers). Authenticate on the server machine first (e.g. `codex login` or `claude auth login`) and set **Binary path** in **Settings → Providers** if needed.
