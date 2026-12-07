#!/usr/bin/env node
// PM2 提交同步：把 pm2 运行时状态对齐到唯一真源 ecosystem.config.cjs。
//
// 分层：paths.js 路径探测 / env-sanitize.js 清洗 env /
//       config-io.js 解析配置块 / sync-core.js 对齐规则 / 本文件 编排。
//
// 语义边界：崩溃自愈走 daemon 内部路径，不经过本脚本 —— 配置不会因崩溃而变。
//   手动 stop = 写 autostart:false，start = 去掉，delete = 整块移除。
//
// 安全：写前备份，写后校验，校验不过回滚；临时文件 + rename，不留半截配置。

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// 库既可以跟着仓库走（开发），也可以装到 ~/.local/lib/pm2sync（使用）。
// 优先用仓库内的，其次用已安装的。
function resolveLib(name) {
  const local = path.join(__dirname, '../lib/pm2sync', name);
  if (fs.existsSync(local)) return local;
  return path.join(process.env.PM2SYNC_HOME
    ? path.join(process.env.PM2SYNC_HOME, 'lib/pm2sync')
    : path.join(require('os').homedir(), '.local/lib/pm2sync'), name);
}

const P = require(resolveLib('paths.js'));
const { computePlan } = require(resolveLib('sync-core.js'));
const cio = require(resolveLib('config-io.js'));

// ── 参数 ─────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const CHECK_ONLY = argv.includes('--check');
const CLEAN_ENV = argv.includes('--clean-env');

if (!P.PM2_BIN) {
  console.error('✗ 找不到 pm2。请把 pm2 装好，或用 PM2SYNC_PM2_BIN 指定路径。');
  process.exit(1);
}

// ── 1. 读运行时 ──────────────────────────────────────────────
let live;
try {
  const raw = execFileSync(process.execPath, [P.PM2_BIN, 'jlist'], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, PM2_HOME: P.PM2_HOME },
  });
  live = JSON.parse(raw.slice(raw.indexOf('[')));
} catch (e) {
  console.error(`✗ 读不到 pm2 运行时状态，未修改配置：${e.message}`);
  process.exit(1);
}

// ── 2. 读配置 ────────────────────────────────────────────────
const ECO = P.ECO_CONFIG;
let text;
try {
  text = fs.readFileSync(ECO, 'utf8');
} catch (e) {
  console.error(`✗ 读不到 ${ECO}，未做任何修改：${e.message}`);
  process.exit(1);
}

const parsed = cio.splitApps(text);
if (!parsed) {
  console.error('✗ 配置结构不符合预期（找不到 apps 数组），未做任何修改');
  process.exit(1);
}

// ── 3. 算变更 ────────────────────────────────────────────────
const plan = computePlan(parsed.blocks, live, { cleanExistingEnv: CLEAN_ENV });

const hasChange = plan.added.length || plan.removed.length || plan.changed.length;

// ── 4. 无变更则不动文件 ──────────────────────────────────────
if (!hasChange) {
  if (!CHECK_ONLY) {
    console.log('配置与运行时一致，无需改动。');
    if (plan.skipped.length) plan.skipped.forEach((s) => console.log('  ! ' + s));
  }
  process.exit(0);
}

if (CHECK_ONLY) {
  console.log('提示：运行时与配置不一致，执行 pm2 save 可固化：');
  if (plan.added.length) console.log(`  未写入配置：${plan.added.join(', ')}`);
  if (plan.removed.length) console.log(`  配置里多余：${plan.removed.join(', ')}`);
  if (plan.changed.length) plan.changed.forEach((c) => console.log('  ' + c));
  if (plan.notDeclared.length) console.log(`  未写入配置（非在线）：${plan.notDeclared.join(', ')}`);
  if (plan.unstable.length) console.log(`  状态异常，配置未动：${plan.unstable.join(', ')}`);
  process.exit(0);
}

// ── 5. 组装新文本 ────────────────────────────────────────────
// 保持"没改动的块一个字节都不变"：用 gapBefore 原样保留块间空白。
let next = parsed.head;
for (const b of plan.kept) next += (b.gapBefore || '') + b.raw;
next += parsed.trailingGap + parsed.tail;

// ── 6. 备份 ──────────────────────────────────────────────────
const HIST = P.HISTORY_DIR;
fs.mkdirSync(HIST, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const bak = path.join(HIST, `ecosystem-${stamp}.cjs`);
fs.writeFileSync(bak, text, 'utf8');

try {
  const olds = fs.readdirSync(HIST)
    .filter((f) => /^ecosystem-\d{14}\.cjs$/.test(f))
    .sort()
    .reverse()
    .slice(50);
  for (const f of olds) fs.unlinkSync(path.join(HIST, f));
} catch { /* 清理失败不影响主流程 */ }

// ── 7. 原子写 + 写后校验 ─────────────────────────────────────
const tmp = `${ECO}.tmp-${process.pid}.cjs`;
fs.writeFileSync(tmp, next, 'utf8');

let check;
try {
  check = execFileSync(process.execPath, ['-e', `
    const c = require(${JSON.stringify(tmp)});
    const apps = c.apps || [];
    if (!apps.length) process.exit(2);
    if (apps.some(a => !a.name || !a.script)) process.exit(3);
    if (new Set(apps.map(a => a.name)).size !== apps.length) process.exit(4);
    console.log(apps.length);
  `], { encoding: 'utf8' }).trim();
} catch (e) {
  try { fs.unlinkSync(tmp); } catch { /* ignore */ }
  console.error('✗ 生成的配置无法解析，已放弃写入，原文件未动。');
  process.exit(1);
}

fs.renameSync(tmp, ECO);

// ── 8. 汇报 ──────────────────────────────────────────────────
console.log(`✓ 已更新 ${ECO.replace(P.HOME, '~')}（${check} 个应用）`);
if (plan.added.length) console.log(`  新增：${plan.added.join(', ')}`);
if (plan.removed.length) console.log(`  移除：${plan.removed.join(', ')}`);
if (plan.changed.length) plan.changed.forEach((c) => console.log(`  对齐：${c}`));
if (plan.unstable.length) console.log(`  状态异常，配置未动：${plan.unstable.join(', ')}`);
if (plan.notDeclared.length) console.log(`  未写入配置（非在线）：${plan.notDeclared.join(', ')}`);
if (plan.skipped.length) plan.skipped.forEach((s) => console.log(`  ! ${s}`));
console.log(`  备份：${bak.replace(P.HOME, '~')}`);
console.log('  下次开机按这份文件启动。');
