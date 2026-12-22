# 交接说明 · PM2 单一真源

给接手的人。读完这一份就能接上，不用翻聊天记录。

---

## 项目

pm2 的开机行为只由一份文件决定：`~/.pm2/ecosystem.config.cjs`。
文件里有什么，开机就起什么。`dump.pm2` 降级成纯缓存，开机不读它。

- 脚本：`bin/`（安装器、提交同步、巡检、开机、回滚）
- 库：`lib/pm2sync/`（路径探测、env 清洗、配置解析、对齐规则）
- 文档：`README.md`（中文）/ `README.en.md`（英文）
- 远程：`https://github.com/gpboyer2/pm2-single-source`（MITNC-1.0，main 分支）

---

## 三条不能破的约定

**一、配置解析不用正则扫全文。**

`lib/pm2sync/config-io.js` 做的是字符串感知的括号配对。env 的值里可能出现 `}`、
`]`、甚至一整段假的 app 块 —— 正则会把它当真的切一刀。

证据（`tests/pm2sync.test.js` 里有这条用例）：一个 env 值里放一段带假 app 块的
模板字符串，旧正则切出 3 块，新解析器切出 2 块且逐字节无损。

**二、布尔值写裸字面量。**

`autostart: false`，不是 `autostart: 'false'`。后者在 JS 里是非空字符串 = 真，
语义完全反过来 —— 本该"开机不起"的服务，开机会被拉起来。

`lib/pm2sync/config-io.js` 的 `q()` 专门处理这个，别绕过它。

**三、只有人手动敲的命令才改配置。**

pm2 崩溃自愈走 daemon 内部路径，不经过同步器。所以：

- `pm2 stop` → 写 `autostart: false`
- `pm2 start` → 去掉 `autostart: false`
- `pm2 delete` → 整块移除
- 崩溃（errored）→ 配置不动

`errored` / `launching` 一律不碰。同步器只认 `stopped` 和 `online`。

---

## 已知边界

- **自动提交只在交互式终端有效**。它靠 `.zshrc` 里的 `pm2()` 包装函数。
  GUI、cron、非交互脚本里的 `pm2 save` 绕不过去 —— 那种情况靠 `boot.log`
  和 `pm2巡检` 兜底。
- **`autostart: false` 是"黏"的，但已自动处理**。已经登记为 `autostart:false`
  的进程，直接 `pm2 start <name>` 会被 executeApp 拦成 stopped，pm2 却报
  "Process successfully started"。现在 zsh 包装函数会把原命令传给 `pm2sync`，
  由 `lib/pm2sync/revive.js` 认出被点名的这类进程 → 去配置里的 `autostart:false`
  → `pm2 start ecosystem --only <names>` 重新下发 → 看到真正 online 才算成功。
  改包装函数时别把参数丢了（`_pm2_sync "$@"`），否则这一步收不到命令。
  只认显式点名的 start/restart；`pm2巡检 --check` 和全量 ecosystem start 不会顺手拉停用项。
- **env 只在新增应用时清洗**。已有应用的 env 是"人写的意图"，同步器不覆盖它，
  所以脏东西不会自愈。`pm2巡检 --clean-env` 可以手动清。
- **清洗只认精确路径片段**，宁可漏不可错删用户自己的 PATH。

---

## 开发

```bash
node tests/pm2sync.test.js          # 单元测试（29 例）
node scripts/ensure-githooks.mjs     # 挂 pre-commit
node scripts/check-secrets.mjs       # 单独跑秘密扫描
```

改了 `lib/` 记得同步装一份到 `~/.local/lib/pm2sync/` —— 运行时用的是那份。

## 装到本机

```bash
./bin/install.sh              # 装到 ~/.local
./bin/install.sh --dry-run    # 只看会做什么
```

装完新开终端窗口让 `.zshrc` 生效。
