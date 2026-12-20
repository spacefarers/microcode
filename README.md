<!-- microcode: this README describes the fork. Upstream's lives at https://github.com/pingdotgg/t3code. -->
<p align="center">
  <img src="./assets/microcode/mark.svg" width="80" height="80" alt="Microcode logo" />
</p>

<h1 align="center">Microcode</h1>

<p align="center">A private, telemetry-free control plane for coding agents.</p>

<p align="center"><em>Microcode is an unofficial fork of T3 Code; not affiliated with T3 Tools, Inc.</em></p>

Microcode runs the coding agents on your machine and gives them one fast interface on desktop, web and phone. It works with Claude Code, Codex, OpenCode and the other agents the upstream project supports, and drives the subscriptions you are already signed in to.

It is built from the [T3 Code](https://github.com/pingdotgg/t3code) source code and merged with upstream regularly. What it changes, and how it stays in sync, is in [MICROCODE.md](./MICROCODE.md).

## Highlights

- **No telemetry.** Upstream's product analytics and diagnostic uploads are removed or turned off.
- **Self-hosted relay.** Remote access through your own Microcode Connect relay, not a hosted service.
- **Its own look.** A Microcode theme and icons.
- **Side chats on mobile.** Pull a thread up past its end on iPhone to start a side chat.
- **Archive instead of settle.** Finished threads are archived and stay searchable; delete the ones you don't need.
- **Runs beside T3 Code.** Its own `microcode` command, `~/.microcode` state folder, port 3883 and app ids, so both can be installed on one machine.

## Get started

```bash
curl -fsSL https://app.microcode.yangm.tech/install.sh | sh
microcode up
```

Then open <https://app.microcode.yangm.tech>. [Getting started](./MICROCODE.md#getting-started) covers Microcode Connect, the desktop and iPhone apps, and updates. To build from source, start with the [development runbook](./docs/operations/00_development.md#first-checkout).

## License

The source code is licensed under the [MIT License](./LICENSE), inherited from T3 Code.

T3 Code, T3 Connect and the T3 marks belong to T3 Tools, Inc. Microcode uses none of them in its product name or artwork, and mentions T3 Code only as plain-text attribution. See [TRADEMARK.md](./TRADEMARK.md).
