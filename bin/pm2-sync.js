#!/usr/bin/env node
// PM2 提交同步：把 pm2 运行时状态对齐到唯一真源 ecosystem.config.cjs。
//
// 分层：paths.js 路径探测 / env-sanitize.js 清洗 env /
//       config-io.js 解析配置块 / sync-core.js 对齐规则 /
//       revive.js 认出被 autostart:false 拦住的目标 / 本文件 编排。
//
// 语义边界：崩溃自愈走 daemon 内部路径，不经过本脚本 —— 配置不会因崩溃而变。
//   手动 stop = 写 autostart:false，start = 去掉，delete = 整块移除。
//   手动 start/restart 撞上 autostart:false（pm2 会假报成功）时，先拉回再同步。
//
// 安全：写前备份，写后校验，校验不过回滚；临时文件 + rename，不留半截配置。

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const { load } = require('./_lib.js');
const P = load('paths.js');
const { computePlan } = load('sync-core.js');
const cio = load('config-io.js');
const { resolveRevive } = load('revive.js');

// ── 参数 ─────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const CHECK_ONLY = argv.includes('--check');
const CLEAN_ENV = argv.includes('--clean-env');

if (!P.PM2_BIN) {
  console.error('✗ 找不到 pm2。请把 pm2 装好，或用 PM2SYNC_PM2_BIN 指定路径。');
  process.exit(1);
}

const ECO = P.ECO_CONFIG;
const PM2_ENV = { ...process.env, PM2_HOME: P.PM2_HOME };

function pm2x(args, opts = {}) {
  return execFileSync(process.execPath, [P.PM2_BIN, ...args], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    env: PM2_ENV,
    ...opts,
  });
}

function readLive() {
  const raw = pm2x(['jlist']);
  return JSON.parse(raw.slice(raw.indexOf('[')));
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** 把块列表拼回全文，未改动的块字节不变 */
function assemble(parsed, blocks) {
  let out = parsed.head;
  for (const b of blocks) out += (b.gapBefore || '') + b.raw;
  out += parsed.trailingGap + parsed.tail;
  return out;
}

/** 备份当前配置。返回备份路径。 */
function backup(text) {
  const HIST = P.HISTORY_DIR;
  fs.mkdirSync(HIST, { recursive: true });
  // 到毫秒：同一次 start 里 revive 与主同步会各写一次配置，秒级时间戳会互相覆盖。
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 17);
  const bak = path.join(HIST, `ecosystem-${stamp}.cjs`);
  fs.writeFileSync(bak, text, 'utf8');
  try {
    const olds = fs.readdirSync(HIST)
      .filter((f) => /^ecosystem-\d{14,17}\.cjs$/.test(f))
      .sort()
      .reverse()
      .slice(50);
    for (const f of olds) fs.unlinkSync(path.join(HIST, f));
  } catch { /* 清理失败不影响主流程 */ }
  return bak;
}

/** 原子写 + 写后校验。校验不过退出，原文件不动。 */
function writeConfig(next) {
  const tmp = `${ECO}.tmp-${process.pid}.cjs`;
  fs.writeFileSync(tmp, next, 'utf8');
  let count;
  try {
    count = execFileSync(process.execPath, ['-e', `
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
  return count;
}

// ── 1. 读运行时与配置 ────────────────────────────────────────
let live;
try {
  live = readLive();
} catch (e) {
  console.error(`✗ 读不到 pm2 运行时状态，未修改配置：${e.message}`);
  process.exit(1);
}

let text;
try {
  text = fs.readFileSync(ECO, 'utf8');
} catch (e) {
  console.error(`✗ 读不到 ${ECO}，未做任何修改：${e.message}`);
  process.exit(1);
}

let parsed = cio.splitApps(text);
if (!parsed) {
  console.error('✗ 配置结构不符合预期（找不到 apps 数组），未做任何修改');
  process.exit(1);
}

// ── 2. 拉回被 autostart:false 拦住的 start/restart 目标 ─────
// 只在人手动敲 start/restart（包装函数会带原命令参数过来）时做；
// --check 只读不动，pm2巡检不会顺手启动任何东西。
if (!CHECK_ONLY && (argv[0] === 'start' || argv[0] === 'restart')) {
  const ecoNames = parsed.blocks.map((b) => cio.getName(b.raw)).filter(Boolean);
  const target = resolveRevive({ argv, live, ecoPath: ECO, ecoNames });
  if (target.names.length) {
    // 2.1 先把配置里的 autostart:false 去掉 —— 不去掉，pm2 下一步照样拦。
    // 配置里本来就没有的这个字段的，也算可拉（运行时可能是从旧快照恢复成 false 的）。
    const declared = new Set(ecoNames);
    const unreadable = new Set();
    const blocks = parsed.blocks.map((b) => {
      const name = cio.getName(b.raw);
      if (!target.names.includes(name)) return b;
      if (cio.getBoolField(b.raw, 'autostart') !== false) return b;
      const r = cio.removeField(b.raw, 'autostart');
      if (!r.ok) { unreadable.add(name); return b; }
      return { ...b, raw: r.block };
    });
    const ready = target.names.filter((n) => declared.has(n) && !unreadable.has(n));

    let startErr = null;
    if (blocks.some((b, i) => b.raw !== parsed.blocks[i].raw)) {
      const oldText = text;
      text = assemble(parsed, blocks);
      backup(oldText);
      writeConfig(text);
      parsed = cio.splitApps(text);
    }

    if (ready.length) {
      // 2.2 以改好的真源重新下发这几个进程，运行时 autostart 才会变回 true。
      try {
        pm2x(['start', ECO, '--only', ready.join(',')]);
      } catch (e) {
        startErr = e;
      }

      // 2.3 等它们真的 online（pm2 CLI 自己说成功不算数）。
      let online = new Set();
      for (let i = 0; i < 12; i++) {
        sleepMs(400);
        try {
          live = readLive();
        } catch { /* 下一轮再读 */ }
        online = new Set(
          live
            .filter((p) => ready.includes(p.name) && p.pm2_env && p.pm2_env.status === 'online')
            .map((p) => p.name)
        );
        if (online.size === ready.length) break;
      }
      const failed = ready.filter((n) => !online.has(n));
      if (failed.length) {
        console.error(`  ! 已去掉配置里的 autostart:false，但仍未拉起：${failed.join(', ')}`);
        if (startErr) console.error(`    pm2 start 报错：${String(startErr.message || startErr).split('\n')[0]}`);
      } else {
        console.log(`  ✓ 已拉回 ${ready.join('、')}（原先被 autostart:false 拦住，开机自启已恢复）`);
      }
    }
    const skipped = target.names.filter((n) => !ready.includes(n));
    if (skipped.length) console.error(`  ! 不在真源里或 autostart 行格式认不得，未拉：${skipped.join(', ')}`);
  }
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
const next = assemble(parsed, plan.kept);

// ── 6. 备份、原子写、校验 ────────────────────────────────────
const bak = backup(text);
const check = writeConfig(next);

// ── 7. 汇报 ──────────────────────────────────────────────────
console.log(`✓ 已更新 ${ECO.replace(P.HOME, '~')}（${check} 个应用）`);
if (plan.added.length) console.log(`  新增：${plan.added.join(', ')}`);
if (plan.removed.length) console.log(`  移除：${plan.removed.join(', ')}`);
if (plan.changed.length) plan.changed.forEach((c) => console.log(`  对齐：${c}`));
if (plan.unstable.length) console.log(`  状态异常，配置未动：${plan.unstable.join(', ')}`);
if (plan.notDeclared.length) console.log(`  未写入配置（非在线）：${plan.notDeclared.join(', ')}`);
if (plan.skipped.length) plan.skipped.forEach((s) => console.log(`  ! ${s}`));
console.log(`  备份：${bak.replace(P.HOME, '~')}`);
console.log('  下次开机按这份文件启动。');
