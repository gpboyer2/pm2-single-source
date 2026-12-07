# macOS 开机自启（LaunchAgent）

登录时自动跑 `bin/pm2-boot.sh`，它只认 `~/.pm2/ecosystem.config.cjs` 这一个真源。

## 装

新建 `~/Library/LaunchAgents/pm2.peng.plist`：

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.PM2</string>
  <key>ProgramArguments</key>
  <array>
    <string>/Users/你的用户名/.local/bin/pm2-boot.sh</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>PM2_HOME</key>
    <string>/Users/你的用户名/.pm2</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
</dict>
</plist>
```

改两处：

- `ProgramArguments` 里的 `/Users/你的用户名` 换成你的实际路径
- `EnvironmentVariables.PATH` 里加上你的 node 路径（`~/.nvm/current/bin`）

装完不用重启，登录时会自动触发。想立刻验证：

```bash
launchctl kickstart -k gui/$(id -u)/com.PM2
tail -20 ~/.pm2/boot.log
```

## 看日志

```
~/.pm2/boot.log
```

结尾应该是：

```
完成：重试 0 个，失败 0 个
===== 开机启动结束 =====
```

## 别跑 pm2 startup

`pm2 startup` 会把这个 plist 改回 `pm2 resurrect` 覆盖掉上面的配置。
resurrect 读的是 `dump.pm2` 快照 —— 那正是这套东西要摆脱的东西。

## Linux

用 systemd user service，逻辑一样：

```ini
# ~/.config/systemd/user/pm2.service
[Unit]
Description=PM2 single source

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=%h/.local/bin/pm2-boot.sh

[Install]
WantedBy=default.target
```

```bash
systemctl --user enable pm2
```
