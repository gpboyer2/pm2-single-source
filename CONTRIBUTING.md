# 参与贡献

感谢你愿意改。

## 提 issue

**最有价值的反馈是「某个服务开机没起来」或「`pm2巡检` 报了我看不懂的问题」** ——
因为这说明配置和实际之间有落差，而修好它对所有人都有用。

提 issue 时请附上：

1. **你的系统**：macOS 还是 Linux，Node.js 与 pm2 的版本
2. **现象**：报什么错、哪个命令报的、期望是什么
3. **相关输出**：`pm2巡检` 的完整输出（它不含密钥，可以直接贴）
4. 如果能截图，附一张

不需要贴你的服务代码、配置里的 `env` 值、任何 token。

## 改代码

```bash
git clone https://github.com/gpboyer2/pm2-single-source.git
cd pm2-single-source
```

改完记得自检：

```bash
node tests/pm2sync.test.js     # 单元测试
node --check bin/pm2-sync.js    # 语法
bash -n bin/pm2-boot.sh         # shell 语法
```

## 几条约定

**配置解析不要用正则扫全文。** `lib/pm2sync/config-io.js` 做的是字符串感知的括号配对 ——
env 的值里可能出现 `}`、`]`、甚至一整段假的 app 块，正则会误切。
改这个文件前先看 `tests/pm2sync.test.js` 里的对应用例。

**布尔值必须写成裸字面量。** `autostart: false`，不是 `autostart: 'false'` ——
后者在 JS 里是非空字符串，等于真，语义完全反过来。

**路径不要硬编码。** 所有跟机器相关的取值走 `lib/pm2sync/paths.js`，由环境变量覆盖。

**不要引入"聪明"的推断。** 这套东西的价值就在于行为可预测：
只有人手动敲的命令才会改配置，崩溃不会。

## 提交前检查（pre-commit）

装上钩子后，每次 `git commit` 会自动跑检查，不通过就拦下提交：

```bash
node scripts/ensure-githooks.mjs    # 装一次即可（写 core.hooksPath）
```

| 检查 | 管什么 |
|---|---|
| `check-comment-limit.mjs` | 注释块行数：文件头 ≤12、函数 ≤8、普通 ≤3；只写作用不写「为什么」 |
| `check-md-filler.mjs` | md 里的 AI 套话（删掉后句子不变的填充词） |
| `check-layout.mjs` | 目录与文件是否落在 `docs/agents/LAYOUT.md` 登记范围内 |
| `check-secrets.mjs` | 是否混入了密钥、token、本机绝对路径 |
