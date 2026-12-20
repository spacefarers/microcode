# Running Microcode in the background

Run Microcode as a background user service on Linux, macOS, or Windows so your host stays reachable without keeping a terminal open.

## Manage the service

Install the `microcode` CLI first ([Command line](./install.md#command-line)), then run these commands on the host machine:

| Task                                    | Command                                                                 |
| --------------------------------------- | ----------------------------------------------------------------------- |
| Set up access from other devices        | `microcode up`                                                          |
| Check how other devices reach it        | `microcode status`                                                      |
| Install and start (or repair)           | `microcode service install`                                             |
| Check status and log path               | `microcode service status`                                              |
| Update to a newer release               | `microcode update <version>` ([Updating](./updating.md))                |
| Restart                                 | `microcode service restart`                                             |
| Stop and remove from startup            | `microcode service uninstall`                                           |
| Remove service, launcher, and downloads | `microcode uninstall` (keeps `~/.microcode/userdata` and `service.env`) |

- Pairing codes are never written to logs; run `microcode pair` or `microcode up` on the host to connect a device.
- `microcode update` asks before restarting (pass `--yes` in scripts). Pin a version with `microcode update 0.1.17-microcode.1`, or downgrade with `--allow-downgrade` ([Updating](./updating.md)).

## Local network access

New services bind to localhost only. Run `microcode up --lan` (sets `T3CODE_LAN=true` in `service.env`) to listen on LAN and Tailscale addresses for direct desktop/mobile connections, or `microcode up --no-lan` to disable it. Anyone on that network can reach the port (gated by pairing). `T3CODE_HOST` overrides `T3CODE_LAN`. Hosted `app.microcode.yangm.tech` always uses Microcode Connect.

## Configure the service environment

Add `KEY=VALUE` entries to `service.env` in your Microcode home directory (`~/.microcode/service.env` by default). Values are literal (quote spaces or `#`; no shell expansion) and survive installs and updates.

```dotenv
T3CODE_PORT=3883
T3CODE_HOST=127.0.0.1
```

- `PATH`, `T3CODE_HOME`, `T3_BOOT_SERVICE_UNIT`, and `T3_SERVICE_LAUNCHER_CONTEXT` cannot be overridden here.
- Run `microcode service restart` after editing (and `chmod 600 ~/.microcode/service.env` if it holds secrets).

## Platform support

- **Linux**: Requires systemd user services with lingering enabled so Microcode starts at boot and survives logout.
- **macOS**: Starts at login, stops at logout. Keep the Mac logged in and awake for unattended access. If agents can't read Desktop/Documents/Downloads, grant Full Disk Access to the `microcode` path in `~/Library/LaunchAgents/com.spacefarers.microcode.service.plist`. That path stays the same across updates, so the grant carries over; a service installed by an older version moves to it on its next update and needs the grant once more.
- **Windows**: Runs windowless via Task Scheduler (`microcode-<domain>-<user>`) while signed in and auto-restarts on exit. Lock the screen instead of signing out for unattended access.

> Note: Signing out of Microcode Connect does not stop or uninstall the background service.

## Keep the server responsive under memory pressure (Linux)

On Linux, agents run at lower priority than the server, but heavy memory use can still trigger the OOM killer. Run as your normal user:

```sh
microcode service protect
```

It previews system changes, asks for confirmation and `sudo`, and optionally protects Tailscale and SSH too. Run `microcode service restart` for OOM-killer protection to take effect, or `microcode service protect --undo` to remove it.

When the host is in trouble, the sidebar (or a pill at the bottom of the thread
list on mobile) says so: **Low on memory** (this can happen before
memory runs out), **Almost out of disk space** (where Microcode keeps its data and
worktrees), **Machine overloaded** (work waiting for a CPU), or **Disk I/O waits**
(some tasks are waiting for disk reads or writes).
A machine that is merely busy shows nothing. With several machines in trouble,
one notice covers them all. On Linux the warning names the agents using the most
memory or CPU, and you can force stop one there to free the machine for the
rest. Their threads also show a warning icon in the thread list.

You can hide the notice until the problem clears, for an hour, or until tomorrow
(on mobile, swipe the pill away to hide it until the problem clears). Hiding
lasts only on that device, and a different problem always shows. A notice hidden
until the problem clears also shows again if the problem comes back later, or if
no device was connected to that machine for a while. The thread warning icons
stay. A machine running an older
Microcode can't tell when a problem clears, so there only the timed choices are
offered and a swipe hides the pill for an hour.

## Troubleshooting

Run `microcode service status` on the host to see the log path and health checks:

| Status                                 | Fix                                                                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `linger-disabled`                      | Run `sudo loginctl enable-linger "$(id -un)"` (or `ssh -t your-server '...'`), then retry setup as your normal user. Never run Microcode as root. |
| `linger-unavailable`                   | Check `loginctl show-user "$(id -un)" --property=Linger` and verify `systemd-logind`.                                                             |
| `user-manager-unavailable`             | Run `systemctl --user status` in a login session to verify systemd user support.                                                                  |
| `service-disabled` / `service-stopped` | Check the log and `systemctl --user status microcode.service`, then run `microcode service install`.                                              |
| `restart-pending`                      | Run `microcode service restart` to switch to the newly installed version.                                                                         |

For Microcode Connect issues, see [Microcode Connect troubleshooting](./t3-connect-troubleshooting.md).

## Reclaim database space

Microcode automatically prunes old internal history while keeping conversations. Older databases that still hold freed space show a **Reclaim** button in **Settings → Maintenance** when at least 1 GiB is reclaimable (pauses the server/agents during repair).

For manually started servers (or CLI use), stop any hand-started server or desktop app and run:

```sh
microcode doctor          # Interactive repair (auto-stops/restarts a background service)
microcode doctor --dry-run
microcode doctor --fix    # Non-interactive recommended repairs
```

- Needs free disk space of ~2× active data size (in `TMPDIR`/`/var/tmp` and beside the database). Large databases can take over an hour.
- `microcode doctor` optionally offers to remove the legacy pre-0.1.0 `state.sqlite` backup only when all active projects and threads exist in the current database (`--fix` never deletes it automatically).
