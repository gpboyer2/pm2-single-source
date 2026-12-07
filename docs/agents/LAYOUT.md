# 目录约定

改代码前先看这里：文件该放在哪、叫什么。

## 顶层

| 路径 | 放什么 |
|---|---|
| `bin/` | 可直接执行的脚本。装到 `~/.local/bin` 的就是这些。 |
| `lib/pm2sync/` | 核心库。不含副作用，纯逻辑为主。 |
| `tests/` | 单元测试。不碰真实 pm2、不碰真实配置。 |
| `docs/agents/` | 目录说明、LaunchAgent 模板这类给人和 agent 看的文档。 |
| `scripts/` | 提交前检查钩子，不参与运行时。 |
| `.githooks/` | git hook 实体，由 `scripts/ensure-githooks.mjs` 挂上。 |

## bin/

| 文件 | 职责 | 装成什么命令 |
|---|---|---|
| `install.sh` | 装到 `~/.local`，写 zsh 包装函数。 | — |
| `pm2-sync.js` | 提交同步。运行时 → 配置。 | `pm2sync` |
| `pm2-inspect.js` | 巡检。配置 vs 运行时。 | `pm2巡检` |
| `pm2-boot.sh` | 开机自启。全量 start 真源。 | `PM2进程守护` |
| `pm2-rollback.sh` | 回滚到历史备份。 | `pm2回滚` |
| `pm2-version.js` | 报出装的是哪个版本、装在哪。 | `pm2版本` |
| `_lib.js` | 定位库目录。bin 里所有脚本的引导。 | — |

`_lib.js` 是最底层的破局点：`bin/` 的脚本要先找到 `lib/pm2sync/` 才能加载 `paths.js`，
而 `paths.js` 就住在 `lib/pm2sync/` 里 —— 鸡生蛋问题靠它解决。

## lib/pm2sync/

| 文件 | 职责 | 依赖 |
|---|---|---|
| `paths.js` | 所有跟机器相关的路径与探测。**改机器只改这里。** | 无 |
| `env-sanitize.js` | 清洗工具/会话注入的环境变量。 | 无 |
| `config-io.js` | 配置块解析与改写（字符串感知、无损）。 | 无 |
| `sync-core.js` | 对齐规则（纯函数）。 | `env-sanitize`、`config-io` |

依赖是单向的：`sync-core` → `config-io` / `env-sanitize`。
不要反向依赖，也不要让 `lib/` 里的模块 `require` `bin/`。

## 安装布局

一份文件都不散落：

```
~/.local/share/pm2-single-source/   唯一运行时根（bin/ lib/ share/ docs/）
~/.local/bin/                        只有软链接
```

`~/.local/bin/` 里放实体文件是错的 —— 会出现两套代码各跑各的。
加新命令时：在 `bin/install.sh` 的 `COMMANDS` 里加一行"命令名:源文件"。

## 命名

- 脚本用 kebab-case（`pm2-sync.js`、`pm2-boot.sh`）。
- 库文件用 kebab-case（`config-io.js`）。
- 装完用户敲的命令不带扩展名，中文命令名保持与大家口头叫的一致
  （`PM2进程守护`、`pm2巡检`、`pm2回滚`）。

## 加新文件时

1. 先在 `docs/agents/LAYOUT.md` 这里登记（`scripts/check-layout.mjs` 会检查）。
2. 脚本类补一条 `tests/` 里的用例。
3. 跑一遍 `node scripts/check-layout.mjs && node scripts/check-secrets.mjs`。
