# CLI reference (`microcode`)

The `microcode` command runs and manages Microcode servers, background services, remote access, threads, workflows, and diagnostics. Run `microcode --help` or `microcode <command> --help` for full flags.

See [Install Microcode](./install.md#command-line) for installation (`curl -fsSL https://app.microcode.yangm.tech/install.sh | sh`).

## Running and connecting

| Command                                | Description                                                                                                                             |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `microcode [path]` / `microcode start` | Start a foreground server and open the web app (optionally in a project directory).                                                     |
| `microcode serve`                      | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                            |
| `microcode app [path]`                 | Open a directory as a project/thread in the running desktop app.                                                                        |
| `microcode up`                         | Interactive setup for remote access (Microcode Connect and/or LAN) plus background service (`--connect`, `--lan`, `--no-lan`, `--yes`). |
| `microcode connect`                    | Manage Microcode Connect (`microcode connect`, `--for <email>`, `request`, `status`, `login`, `logout`, `link`, `unlink`).              |
| `microcode status`                     | Show how other devices can reach this host (`--json`).                                                                                  |
| `microcode pair`                       | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                                           |

## Background service and updates

| Command                      | Description                                                                                                                                         |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `microcode service`          | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `microcode update [version]` | Update `microcode` and the service (`--github-token`, `--allow-downgrade`, `--yes`); see [Updating](./updating.md).                                 |
| `microcode install`          | Install this version as the `microcode` command. To install the background service, run `microcode service install`.                                |
| `microcode uninstall`        | Remove the launcher, background service, and downloaded versions (keeps `~/.microcode/userdata` and `service.env`).                                 |

## Threads, projects, and workflows

| Command              | Description                                                                                                                                                                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `microcode thread`   | Script threads on the host (`start`, `send`, `show`, `configure`, `list`; supports `--wait`, `--json`, `--worktree`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-microcode-thread). |
| `microcode bot`      | Keep an automation's threads out of your own list (`add <thread> <name>`, `remove <thread>`). See [Bots](./thread-sidebar.md#bots).                                                                                               |
| `microcode project`  | Manage projects on the host (e.g. `microcode project add <path> --track <folder>`).                                                                                                                                               |
| `microcode workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                                            |

## Environments, auth, themes, and policy

| Command                 | Description                                                                                                                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `microcode environment` | Name this environment on every device (`microcode environment name "Big Box"`, `--reset`), or link peer environments (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `microcode auth`        | Manage pairing codes, sessions, and Microcode Connect device approvals (`pairing create`, `session list/revoke/issue`, `connect-device list/approve/revoke`).                                |
| `microcode theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                          |
| `microcode policy`      | Validate, inspect, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`).                                                    |

## Diagnostics and maintenance

| Command                   | Description                                                                                                      |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `microcode doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read.       |
| `microcode browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.         |
| `microcode browser open`  | Open a URL in the thread's built-in browser or the default browser; Linux terminals use it as `BROWSER`.         |
| `microcode trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                                   |
| `microcode triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the Microcode triage playbook.                   |
| `microcode feedback`      | Save or inspect local agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`). |
