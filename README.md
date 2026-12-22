# PM2 单一真源

让 pm2 的开机行为只由一份文件决定：`~/.pm2/ecosystem.config.cjs`。文件里有什么，开机就起什么。

![平台](https://img.shields.io/badge/平台-macOS%20%2F%20Linux-7c5cff) ![工具](https://img.shields.io/badge/工具-PM2%20%20v7-7c5cff) · [English](README.en.md)

## 亮点

- **一份文件说了算**：开机起什么，只看 `ecosystem.config.cjs`。不再有第二份名单、也不再从 `dump.pm2` 反推。
- **停和删分得清**：`pm2 stop` 保留声明但开机不起（写 `autostart: false`），`pm2 delete` 才整块移除。停掉的服务不会被下次开机偷偷拉起来。
- **start 不说假话**：pm2 的 `autostart: false` 会把手动 `start` 悄悄拦成 stopped 却报成功。手动对停用项敲 `pm2 start <id|名字>` 时自动去掉这个拦住、重新拉起，并等到真的 online 再报；只拉你点名的，不动别的停用项。
- **崩了不算停**：服务自己崩溃时配置纹丝不动 —— 只有你手动敲的 `stop` / `start` 才算「意图」。
- **改前有备份**：每次提交前自动备份到 `~/.pm2/history/`，写完校验，校验不过自动回滚。
- **查得清**：一条命令看出「配置声明了什么、实际跑着什么、差在哪」。

## 解决什么问题

pm2 自带的两份配置会打架：

| | pm2 的 `dump.pm2` | 你的 `ecosystem.config.cjs` |
|---|---|---|
| 谁写的 | pm2 自动快照 | 你手写 |
| 什么时候写 | 每次 `pm2 save` | 你自己改 |
| 开机谁读它 | `pm2 resurrect` | 你的启动脚本 |

两边不一致时，你以为配好了，开机起来的东西却不是那回事。更糟的是 `dump.pm2` 会把
运行时的环境变量一起存下来 —— 包括 AI 工具、会话注入的临时变量，下次开机原样灌进所有服务。

这套东西的做法：**只认手写的那份**，`dump.pm2` 降级成纯缓存，开机不读它。

## 安装

需要 Node.js 18+ 和已安装的 pm2。

```bash
git clone https://github.com/gpboyer2/pm2-single-source.git
cd pm2-single-source
./bin/install.sh
```

装完新开一个终端窗口（让 `.zshrc` 生效），然后：

```bash
pm2巡检     # 看一致性
pm2 save    # 提交一次
```

手动验证开机流程（不用重启电脑）：

```bash
PM2进程守护
```

### 命令

| 命令 | 作用 |
|---|---|
| `PM2进程守护` | 开机自启，全量起真源里的服务 |
| `pm2巡检` | 看一致性：声明了什么、实际跑着什么、差在哪 |
| `pm2巡检 --clean-env` | 顺手清掉 env 里的工具污染 |
| `pm2回滚` | 回滚到某次历史备份 |
| `pm2sync` | 提交同步（一般由 pm2 包装函数自动调） |
| `pm2版本` | 报出装的是哪个版本、装在哪 |

### 装到哪

一份文件都不散落。所有可执行文件只装在**一个根**，`~/.local/bin/` 里只有软链接：

```
~/.local/share/pm2-single-source/     唯一运行时根
├── bin/      可执行文件（5 个 + 引导）
├── lib/      库
├── share/    VERSION（装的是哪个版本）
└── docs/     文档随版本走

~/.local/bin/                          只有软链接
├── PM2进程守护 → ../share/pm2-single-source/bin/pm2-boot.sh
├── pm2巡检     → ../share/pm2-single-source/bin/pm2-inspect.js
└── ...
```

源码是唯一真源，改完跑一次 `./bin/install.sh` 就同步过来 —— 不会出现"两套代码各跑各的"。
`pm2版本` 会报出装的是哪版、跟仓库差多少。

重新安装是幂等的：重复跑不会产生第二份文件。
拆掉用 `./bin/install.sh --uninstall`（不动 `~/.pm2/` 里的配置）。

## 使用

日常不需要额外命令 —— 装完后你照常用 pm2，只是多了一层同步：

- `pm2 start <name>` / `pm2 stop <name>` / `pm2 delete <name>` / `pm2 save` 之后，配置自动对齐。
- `pm2巡检` 看当前状态：哪些声明了没跑、哪些跑了没声明、env 里有没有脏东西。
- `pm2巡检 --clean-env` 顺手把 env 里的工具污染清掉。
- `pm2-rollback` 回滚到某次历史备份。

### 配置文件长什么样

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
      autostart: false,   // ← 我手动停的，开机不要起
      autorestart: true,
      env: {},
    },
  ],
};
```

### 开机自启（macOS）

```bash
cp docs/agents/LAUNCHAGENT.md ~/Library/LaunchAgents/  # 按里面的说明改路径
```

**不要重跑 `pm2 startup`** —— 它会把启动项改回 `pm2 resurrect`，覆盖掉指向本脚本的配置。

## 要求

- Node.js 18+
- pm2 7.x
- macOS 或 Linux（开机自启的 LaunchAgent 部分是 macOS 专属，Linux 换成 systemd 即可）

## 目录

```
bin/           可执行脚本（安装器、提交同步、巡检、开机、回滚）
lib/pm2sync/   核心库（路径探测、env 清洗、配置解析、对齐规则）
tests/         单元测试
docs/agents/   目录说明、LaunchAgent 模板
scripts/       提交前检查钩子
```

## 许可证

MITNC-1.0（MIT + NO CLAUDE）—— 见 [LICENSE](LICENSE)。
