// 拉回被 autostart:false 拦住的进程。
//
// pm2 的 autostart 语义是"添加时不自动启动"（--no-autostart），不是"开机别起"。
// 一旦进程以 autostart:false 注册，之后 `pm2 start <id|name>` / `pm2 restart <id|name>`
// 会被 God.executeApp 里的 autostart 检查直接拦成 stopped，CLI 却报
// "Process successfully started"。
//
// 这里只负责一件事：从一条 start / restart 命令里认出"用户明确点名要起的进程"，
// 再从运行时里挑出其中确实被 autostart:false 拦住的那些（stopped + autostart===false）。
// 不碰没点名的进程，也不碰 online / errored 的进程。
//
// 纯函数：不执行 pm2，不读写文件。

const path = require('path');
const os = require('os');

// 只放没有取值的开关。带取值的选项（--watch-delay 4 之类）里的数字可能恰好
// 是某个 pm2 id，认不了就整条放弃，宁可不修也不能误启动没点名的进程。
const BOOL_FLAGS = new Set([
  '--update-env', '--force', '--attach', '--no-color', '--color', '--silent',
  '--watch', '--no-vizion', '--no-autorestart', '--no-treekill', '--no-pmx',
  '--no-automation', '--merge-logs', '--wait-ready', '--ignore-watch',
]);

function expandHome(p) {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

function isEcoPath(tok, ecoPath) {
  if (!tok || !ecoPath) return false;
  return path.resolve(expandHome(tok)) === path.resolve(ecoPath);
}

/** 取 --only 的值（支持 --only a,b / --only=a,b / -o a,b） */
function readOnly(args) {
  let vals = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--only' || a === '-o') {
      if (i + 1 < args.length) vals = args[++i].split(',');
    } else if (a.startsWith('--only=')) {
      vals = a.slice('--only='.length).split(',');
    }
  }
  return vals.map((s) => s.trim()).filter(Boolean);
}

/**
 * @param {object} input
 * @param {string[]} input.argv   pm2sync 收到的参数（与 pm2 命令一致，如 ['start','4','5']）
 * @param {object[]} input.live   pm2 jlist 的结果
 * @param {string}   input.ecoPath 唯一真源 ecosystem.config.cjs 的绝对路径
 * @param {string[]} input.ecoNames 配置里声明的应用名
 * @returns {{targets: string[], names: string[]}} targets = 点名目标；names = 其中被 autostart:false 拦住的
 */
function resolveRevive({ argv, live, ecoPath, ecoNames = [] }) {
  const out = { targets: [], names: [] };
  if (!Array.isArray(argv) || !Array.isArray(live) || !argv.length) return out;
  const action = argv[0];
  if (action !== 'start' && action !== 'restart') return out;
  const args = argv.slice(1);
  if (!args.length) return out;

  const liveByName = new Map(live.map((p) => [p.name, p]));
  const targets = new Set();
  const usesEco = args.some((a) => !a.startsWith('-') && isEcoPath(a, ecoPath));

  if (usesEco) {
    // `pm2 start ecosystem --only a,b`：显式指名才拉。
    // 不带 --only 的全量 start 保持 pm2 原样（autostart:false 的依旧停着），不扩大意图。
    const only = readOnly(args);
    if (!only.length) return out;
    for (const n of only) if (ecoNames.includes(n)) targets.add(n);
  } else {
    for (const a of args) {
      if (a.startsWith('-')) {
        if (BOOL_FLAGS.has(a)) continue;
        return out;
      }
      if (a === 'all') {
        for (const p of live) targets.add(p.name);
        continue;
      }
      if (/^\d+$/.test(a)) {
        const p = live.find((x) => String(x.pm_id) === a);
        if (!p) return out;
        targets.add(p.name);
        continue;
      }
      if (liveByName.has(a)) {
        targets.add(a);
        continue;
      }
      return out;
    }
  }

  out.targets = [...targets];
  out.names = out.targets.filter((n) => {
    const p = liveByName.get(n);
    const e = (p && p.pm2_env) || {};
    // errored 也算：自动重启被关掉的进程崩了之后，手动 start 同样会被拦。
    return (e.status === 'stopped' || e.status === 'errored') && e.autostart === false;
  });
  return out;
}

module.exports = { resolveRevive, readOnly, BOOL_FLAGS };
