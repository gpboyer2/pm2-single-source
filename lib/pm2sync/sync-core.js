// 对齐规则：把 pm2 运行时状态映射到配置文件内容。
//
// 纯函数：输入 = (配置块列表, 运行时进程列表)，输出 = 变更清单。不碰文件、不碰 pm2。
//
// 规则：online 且配置里没有 → 新增；stopped 且配置里没有 → 不新增但记录；
//       运行时没有但配置里有 → 移除；两者都有 → 保留块并对齐。
//
// 开机意图：online → 去掉 autostart:false；stopped → 写上；其它 → 不动。
//
// 有意不做：不重写已有应用的 env（env 是人写的意图），但会清洗工具注入的值。

const { sanitizeEnv } = require('./env-sanitize');
const cio = require('./config-io');

/**
 * 计算对齐结果。
 * @param {Array<{raw:string}>} blocks   配置里的 app 块（按原顺序）
 * @param {Array<object>} live          pm2 jlist 的进程数组
 * @param {object} opts
 * @returns {{kept: Array, added: string[], removed: string[], changed: string[], skipped: string[], unstable: string[], notDeclared: string[]}}
 */
function computePlan(blocks, live, opts = {}) {
  const { cleanExistingEnv = false } = opts;

  const liveByName = new Map(live.map((p) => [p.name, p]));
  const existingNames = new Set(blocks.map((b) => cio.getName(b.raw)).filter(Boolean));

  const kept = [];
  const added = [];
  const removed = [];
  const changed = [];
  const skipped = [];
  const unstable = [];

  for (const b of blocks) {
    const name = cio.getName(b.raw);
    if (!name) { skipped.push('有个块没有 name，原样保留'); kept.push(b); continue; }

    const p = liveByName.get(name);
    if (!p) {
      removed.push(name);
      continue;
    }

    const e = p.pm2_env || {};
    let cur = b.raw;

    // script / cwd 对齐
    const curScript = cio.getField(cur, 'script');
    const curCwd = cio.getField(cur, 'cwd');
    if (curScript && e.pm_exec_path && curScript !== e.pm_exec_path) {
      const r = cio.setField(cur, 'script', e.pm_exec_path);
      if (r.ok) { cur = r.block; changed.push(`${name} script → ${e.pm_exec_path}`); }
      else skipped.push(`${name} 的 script 行格式特殊，未改`);
    }
    if (curCwd && e.pm_cwd && curCwd !== e.pm_cwd) {
      const r = cio.setField(cur, 'cwd', e.pm_cwd);
      if (r.ok) { cur = r.block; changed.push(`${name} cwd → ${e.pm_cwd}`); }
      else skipped.push(`${name} 的 cwd 行格式特殊，未改`);
    }

    // 开机意图对齐
    const curAuto = cio.getBoolField(cur, 'autostart');
    if (e.status === 'online') {
      if (curAuto === false) {
        const r = cio.removeField(cur, 'autostart');
        if (r.ok) { cur = r.block; changed.push(`${name} 恢复开机自启`); }
        else skipped.push(`${name} 的 autostart 行格式特殊，未改`);
      }
    } else if (e.status === 'stopped') {
      if (curAuto !== false) {
        const r = cio.setField(cur, 'autostart', false);
        if (r.ok) { cur = r.block; changed.push(`${name} 设为开机不自启`); }
        else skipped.push(`${name} 的 autostart 行格式特殊，未改`);
      }
    } else {
      unstable.push(`${name}（${e.status}）`);
    }

    // env 清洗（默认只清"新增应用"的 env；既有应用可选清理）
    if (cleanExistingEnv) {
      const envKeys = cio.getEnvKeys(cur);
      if (envKeys.length) {
        const r = cleanEnvInBlock(cur, name);
        if (r.block !== cur) {
          cur = r.block;
          changed.push(`${name} 清洗 env（${r.removed.join(', ') || '已处理'}）`);
        }
      }
    }

    kept.push({ raw: cur, gapBefore: b.gapBefore || '' });
  }

  // 新增：只收 online
  const notDeclared = [];
  for (const p of live) {
    if (existingNames.has(p.name)) continue;
    const e = p.pm2_env || {};
    if (e.status !== 'online') {
      notDeclared.push(`${p.name}（${e.status}）`);
      continue;
    }
    kept.push({ raw: renderApp(p.name, e), gapBefore: '    ' });
    added.push(p.name);
  }

  return { kept, added, removed, changed, skipped, unstable, notDeclared };
}

/** 清理既有块里的 env（删掉工具注入的键与值） */
function cleanEnvInBlock(block, appName) {
  const m = block.match(/^(      env: \{\n)([\s\S]*?)(^      \},$)/m);
  if (!m) return { block, removed: [] };

  const removed = [];
  let body = m[2];
  const lines = body.split('\n');
  const keptLines = [];
  const keepName = new Set([appName]);

  for (const line of lines) {
    const km = line.match(/^        (\w+): (.*),$/);
    if (!km) { keptLines.push(line); continue; }
    const [, k, rawVal] = km;
    const val = cio.unquote(rawVal);
    const res = sanitizeEnv({ [k]: val }, { keepNames: keepName, cleanPath: true, cleanValues: true });
    if (res.env[k] === undefined) {
      removed.push(k);
      continue;
    }
    if (res.env[k] !== val) {
      // 整行重建：键名 + ": " + 重新引用的值。
      // 注意不能只替换值部分 —— 原来的引号风格/转义要一并丢掉重写，
      // 否则会出现 "PATH'...'" 这种缺冒号的坏语法。
      keptLines.push(`        ${k}: ${cio.q(res.env[k])},`);
      removed.push(`${k}(值已清洗)`);
      continue;
    }
    keptLines.push(line);
  }

  if (!removed.length) return { block, removed: [] };
  const newBlock = block.replace(m[0], m[1] + keptLines.join('\n') + m[3]);
  return { block: newBlock, removed };
}

/** 渲染一个新 app 块（新增到配置里的） */
function renderApp(name, e) {
  const lines = ['{', `      name: ${cio.q(name)},`, `      script: ${cio.q(e.pm_exec_path || '')},`];
  if (e.pm_cwd) lines.push(`      cwd: ${cio.q(e.pm_cwd)},`);
  if (e.exec_interpreter && e.exec_interpreter !== 'node') {
    lines.push(`      interpreter: ${cio.q(e.exec_interpreter)},`);
  }
  const args = e.args || (e.pm2_env && e.pm2_env.args);
  if (Array.isArray(args) && args.length) {
    lines.push(`      args: [${args.map((a) => cio.q(String(a))).join(', ')}],`);
  }
  lines.push('      autorestart: true,');
  const { env } = sanitizeEnv(e.env, { cleanPath: true, cleanValues: true });
  lines.push('      env: {');
  for (const k of Object.keys(env).sort()) lines.push(`        ${k}: ${cio.q(env[k])},`);
  lines.push('      },');
  lines.push('    },');
  return lines.join('\n');
}

module.exports = { computePlan, renderApp, cleanEnvInBlock };
