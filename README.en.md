# PM2 Single Source of Truth

Make pm2's boot behavior depend on exactly one file: `~/.pm2/ecosystem.config.cjs`. What's in the file is what starts at boot.

![Platform](https://img.shields.io/badge/platform-macOS%20%2F%20Linux-7c5cff) ![Tool](https://img.shields.io/badge/tool-PM2%20%20v7-7c5cff) · [简体中文](README.md)

## Highlights

- **One file decides**: what starts at boot is read only from `ecosystem.config.cjs`. No second list, no reverse-engineering from `dump.pm2`.
- **Stop and delete differ**: `pm2 stop` keeps the declaration but skips it at boot (`autostart: false`); `pm2 delete` removes it entirely. A stopped service won't sneak back on the next reboot.
- **`start` stops lying**: pm2 silently turns a manual `start` of an `autostart: false` app into a stopped process while still reporting success. A manual `pm2 start <id|name>` now removes that block, relaunches it, and only reports success after it is really online; only the targets you named are touched.
- **A crash is not a stop**: when a service crashes on its own the config stays untouched — only a `stop` / `start` you typed counts as intent.
- **Backed up before writing**: every commit backs up to `~/.pm2/history/` first, validates afterwards, and rolls back if validation fails.
- **Diagnosable**: one command shows what the config declares, what actually runs, and where they differ.

## The problem

pm2 ships two configs that drift apart:

| | pm2's `dump.pm2` | your `ecosystem.config.cjs` |
|---|---|---|
| Written by | pm2, automatically | you, by hand |
| Written when | every `pm2 save` | whenever you edit it |
| Read at boot by | `pm2 resurrect` | your startup script |

When they disagree, you think it's configured, but boot brings up something else. Worse, `dump.pm2` stores the runtime environment along with the process list — including temporary variables injected by AI tools and sessions — and replays them into every service on the next boot.

This approach fixes that: **only your hand-written file counts**; `dump.pm2` degrades to a pure cache that boot never reads.

## Install

Requires Node.js 18+ and pm2 already installed.

```bash
git clone https://github.com/gpboyer2/pm2-single-source.git
cd pm2-single-source
./bin/install.sh
```

Open a new terminal window so `.zshrc` takes effect, then:

```bash
pm2巡检     # inspect consistency
pm2 save    # commit once
```

Verify the boot flow without rebooting:

```bash
PM2进程守护
```

### Commands

| Command | What it does |
|---|---|
| `PM2进程守护` | boot: start everything the source file declares |
| `pm2巡检` | inspect: what's declared, what's running, where they differ |
| `pm2巡检 --clean-env` | also strips tool pollution from env |
| `pm2回滚` | restore a previous backup |
| `pm2sync` | commit sync (normally called by the pm2 wrapper) |
| `pm2版本` | which version is installed, and where |

### Where it installs

Nothing is scattered. All executables live under **one root**; `~/.local/bin/` holds only symlinks:

```
~/.local/share/pm2-single-source/     single runtime root
├── bin/      executables (5 + bootstrap)
├── lib/      libraries
├── share/    VERSION (which build is installed)
└── docs/     docs travel with the version

~/.local/bin/                          symlinks only
├── PM2进程守护 → ../share/pm2-single-source/bin/pm2-boot.sh
├── pm2巡检     → ../share/pm2-single-source/bin/pm2-inspect.js
└── ...
```

The source is the single truth — edit it, run `./bin/install.sh`, and the change lands.
You never end up with two copies drifting apart. `pm2版本` reports which build is running.

Reinstalling is idempotent. `./bin/install.sh --uninstall` removes the links and the install root
(leaving `~/.pm2/` untouched).

## Usage

No extra commands in the daily loop — after install you use pm2 as usual, with one extra layer of syncing:

- After `pm2 start <name>` / `pm2 stop <name>` / `pm2 delete <name>` / `pm2 save`, the config realigns itself.
- `pm2巡检` shows current state: declared but not running, running but not declared, dirty env vars.
- `pm2巡检 --clean-env` also strips tool pollution from env.
- `pm2-rollback` restores a previous backup.

### What the config looks like

```js
module.exports = {
  apps: [
    {
      name: 'my-api',
      script: '/path/to/server.js',
      cwd: '/path/to',
      autorestart: true,
      env: {
        PORT: '3000',
      },
    },
    {
      name: 'my-worker',
      script: '/path/to/worker.js',
      cwd: '/path/to',
      autostart: false,   // ← I stopped it on purpose, don't start it at boot
      autorestart: true,
      env: {},
    },
  ],
};
```

### Boot on macOS

```bash
cp docs/agents/LAUNCHAGENT.md ~/Library/LaunchAgents/  # edit the paths as described inside
```

**Don't re-run `pm2 startup`** — it rewrites the launch item back to `pm2 resurrect`, overwriting the setup that points at this script.

## Requirements

- Node.js 18+
- pm2 7.x
- macOS or Linux (the LaunchAgent boot wiring is macOS-specific; use systemd on Linux)

## Layout

```
bin/           executable scripts (installer, sync, inspect, boot, rollback)
lib/pm2sync/   core library (path detection, env sanitizer, config parser, align rules)
tests/         unit tests
docs/agents/   layout notes, LaunchAgent template
scripts/       pre-commit check hooks
```

## License

MITNC-1.0 (MIT + NO CLAUDE) — see [LICENSE](LICENSE).
