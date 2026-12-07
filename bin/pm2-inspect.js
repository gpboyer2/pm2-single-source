#!/usr/bin/env node
// PM2 声明一致性巡检
//
// 前提：ecosystem.config.cjs 是唯一真源。
// 本脚本检查运行时是否偏离了这份声明，共五类：
//   1 未注册   —— 配置里有，pm2 里没有（开机不会启动）
//   2 非在线   —— 配置里有，但状态不是 online
//   3 未声明   —— 在线，但配置里没有（重启后会消失，属于"漏网服务"）
//   4 定义漂移 —— 顶层配置与该应用目录下自带 ecosystem 的 script 不一致
//   5 env 污染 —— 配置里残留着 AI 工具/会话注入的变量
//
// 退出码：0 全绿；1 有问题；2 读不到 pm2 状态

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

function resolveLib(name) {
  const local = path.join(__dirname, '../lib/pm2sync', name);
  if (fs.existsSync(local)) return local;
  return path.join(process.env.PM2SYNC_HOME
    ? path.join(process.env.PM2SYNC_HOME, 'lib/pm2sync')
    : path.join(os.homedir(), '.local/lib/pm2sync'), name);
}

const P = require(resolveLib('paths.js'));

const ECO = P.ECO_CONFIG;
let sanitize = null;
try {
  sanitize = require(resolveLib('env-sanitize.js'));
} catch { /* 清洗模块缺失时只跳过 env 检查 */ }

let declared;
try {
  declared = (require(ECO).apps || []);
} catch (e) {
  console.error(`✗ 读不了配置 ${ECO}：${e.message}`);
  process.exit(1);
}

let live = [];
try {
  const out = execFileSync(process.execPath, [P.PM2_BIN, 'jlist'], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, PM2_HOME: P.PM2_HOME },
  });
  live = JSON.parse(out.slice(out.indexOf('[')));
} catch (e) {
  console.error(`✗ 读不到 pm2 运行时状态：${e.message}`);
  process.exit(2);
}

const liveMap = new Map(live.map((p) => [p.name, p]));
const declNames = new Set(declared.map((a) => a.name));
const problems = [];
const notes = [];

for (const a of declared) {
  const p = liveMap.get(a.name);
  if (!p) {
    problems.push(`未注册    ${a.name}  —— 配置里有，pm2 里没有`);
    continue;
  }
  const st = p.pm2_env && p.pm2_env.status;
  // autostart:false = 人手动停过，开机保持停 —— 停着是预期，不算故障
  if (a.autostart === false) {
    if (st === 'stopped') {
      notes.push(`保持停止  ${a.name}  —— autostart:false，开机不自启`);
    } else {
      notes.push(`在跑      ${a.name}  —— 声明为 autostart:false，但当前 ${st}（下次开机不会起）`);
    }
    continue;
  }
  if (st !== 'online') problems.push(`非在线    ${a.name}  —— 当前 ${st}`);
}

for (const p of live) {
  const st = p.pm2_env && p.pm2_env.status;
  if (st === 'online' && !declNames.has(p.name)) {
    problems.push(`未声明    ${p.name}  —— 在线但配置里没有，重启后不会自己回来`);
  }
}

const toAbs = (app, s) => (path.isAbsolute(s) ? s : path.resolve(app.cwd || '', s));
for (const a of declared) {
  const projEco = path.join(a.cwd || '', 'ecosystem.config.cjs');
  if (!fs.existsSync(projEco)) continue;
  if (path.resolve(projEco) === path.resolve(ECO)) continue;
  let pa;
  try {
    pa = (require(projEco).apps || []).find((x) => x.name === a.name);
  } catch {
    continue;
  }
  if (!pa) continue;
  if (path.resolve(toAbs(a, a.script)) !== path.resolve(toAbs(pa, pa.script))) {
    problems.push(`定义漂移  ${a.name}  —— 顶层=${a.script} / 项目=${pa.script}`);
  }
}

// env 污染检查：配置里不该有 AI 工具/会话注入的痕迹
if (sanitize) {
  for (const a of declared) {
    const env = a.env || {};
    const bad = [];
    for (const [k, v] of Object.entries(env)) {
      if (sanitize.DROP_EXACT.has(k) || sanitize.DROP_PREFIXES.some((p) => k.startsWith(p))) {
        bad.push(k);
        continue;
      }
      if (k === 'PATH' || k === 'Path') {
        const r = sanitize.cleanPathValue(v);
        if (r.changed) bad.push('PATH(含工具目录)');
        continue;
      }
      if (sanitize.isPoisonValue(v)) bad.push(`${k}(值指向工具目录)`);
    }
    if (bad.length) {
      notes.push(`env 污染  ${a.name}  —— ${bad.join(', ')}`);
    }
  }
}

console.log(`真源：${ECO}`);
console.log(`声明 ${declared.length} 个，运行时在线 ${live.filter((p) => p.pm2_env && p.pm2_env.status === 'online').length} 个`);

if (notes.length) {
  console.log('\n说明：');
  for (const s of notes) console.log('  · ' + s);
}
if (problems.length) {
  console.log('\n需要处理：');
  for (const s of problems) console.log('  ✗ ' + s);
}
if (!problems.length) {
  console.log('\n✓ 运行时与声明完全一致');
}

process.exit(problems.length ? 1 : 0);
