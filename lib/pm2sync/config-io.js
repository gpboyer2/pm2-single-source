// 配置读写：把 ~/.pm2/ecosystem.config.cjs 当作"结构化但保留人手写格式"的文件处理。
//
// 为什么不用 require() 直接读、改完再 dump：
//   那会把用户手写的注释、字段顺序、引号风格全部抹平，文件变成机器产物 ——
//   而这份文件是"人写意图"的载体，抹平就等于抹掉意图。
//
// 为什么不用单条正则扫整个文件：
//   正则要在"字符串字面量"和"代码"之间做区分，做不到就会误伤。
//   例如 env 的值里出现一行恰好是 "    }," 的文本，正则会当成 app 块结束。
//
// 这里的做法：按"块"切分，每块内部用行级状态机跟踪大括号深度，
// 字符串里的花括号不参与配对，从而不会误切。

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// ── 字符串字面量感知的行扫描 ─────────────────────────────────
// 目的：找出每个 app 块的起止行，且不把字符串里的括号当真括号。

/**
 * 扫描一段文本，返回每行结束时的花括号深度，以及该行是否"在字符串里收尾"。
 * 只处理单引号/双引号/反引号三种字面量，够覆盖手写配置的实际形态。
 */
function scanDepths(text) {
  const lines = text.split('\n');
  const depths = [];
  let depth = 0;
  let inS = null; // 当前所在字符串的引号类型
  let escaped = false;

  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inS) {
        if (escaped) { escaped = false; continue; }
        if (ch === '\\') { escaped = true; continue; }
        if (ch === inS) inS = null;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') { inS = ch; continue; }
      if (ch === '/' && line[i + 1] === '/') break; // 行注释，剩下不管
      if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') depth--;
    }
    depths.push(depth);
  }
  return { lines, depths };
}

/**
 * 把配置文本切成"头部 + 若干 app 块 + 尾部"。
 * 块的位置以字符偏移记录，便于原样保留未改动的部分。
 */
function splitApps(text) {
  const openIdx = text.indexOf('  apps: [');
  if (openIdx < 0) return null;

  // apps 数组的起始 "[" 之后
  const arrStart = text.indexOf('[', openIdx) + 1;

  // 从 arrStart 开始扫描，找 apps 数组的结束 "]"。
  // 注意：数组的 "[" 已经被切掉了，所以数组闭合 "]" 会让相对深度变成 -1。
  let depth = 0;
  let inS = null;
  let escaped = false;
  let arrEnd = -1;
  for (let i = arrStart; i < text.length; i++) {
    const ch = text[i];
    if (inS) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === inS) inS = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { inS = ch; continue; }
    if (ch === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') {
      depth--;
      if (depth < 0) { arrEnd = i; break; }   // 闭合 apps 数组的 "]"
    }
  }
  if (arrEnd < 0) return null;

  const head = text.slice(0, arrStart);
  const body = text.slice(arrStart, arrEnd);
  const tail = text.slice(arrEnd);

  // 在 body 里找顶层 app 块。
  // body 从 "[" 之后开始，所以第一个 "{" 就已经处于深度 1。
  //
  // 每个块额外记录 gapBefore —— 块前面那段空白/注释。
  // 拼回去时用它还原，才能做到"未改动的部分一个字节都不变"。
  const blocks = [];
  let d2 = 0;
  let inS2 = null;
  let esc2 = false;
  let blockStart = -1;
  let cursor = 0;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (inS2) {
      if (esc2) { esc2 = false; continue; }
      if (ch === '\\') { esc2 = true; continue; }
      if (ch === inS2) inS2 = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { inS2 = ch; continue; }
    if (ch === '/' && body[i + 1] === '/') {
      while (i < body.length && body[i] !== '\n') i++;
      continue;
    }
    if (ch === '{' || ch === '[') {
      d2++;
      // 深度 1 的 "{" 就是 app 块的开始
      if (d2 === 1 && ch === '{') {
        blockStart = i;
        blocks.push({ raw: '', startOffset: i, endOffset: i, gapBefore: body.slice(cursor, i) });
      }
      continue;
    }
    if (ch === '}' || ch === ']') {
      d2--;
      if (d2 === 0 && blockStart >= 0) {
        const last = blocks[blocks.length - 1];
        last.raw = body.slice(blockStart, i + 1);
        last.endOffset = i + 1;
        cursor = i + 1;
        blockStart = -1;
      }
      continue;
    }
  }

  // 末块之后、数组闭合 "]" 之前的空白
  const trailingGap = body.slice(cursor);

  return { head, body, tail, blocks, trailingGap };
}

/** 按原样把切分结果拼回去（用于验证"无损"） */
function reassemble(r) {
  let out = r.head;
  for (const b of r.blocks) out += b.gapBefore + b.raw;
  out += r.trailingGap + r.tail;
  return out;
}

// 计算一行带来的花括号深度变化（忽略字符串与注释）
function countDelta(line) {
  let delta = 0;
  let inS = null;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inS) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === inS) inS = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { inS = ch; continue; }
    if (ch === '/' && line[i + 1] === '/') break;
    if (ch === '{' || ch === '[') delta++;
    else if (ch === '}' || ch === ']') delta--;
  }
  return delta;
}

// ── 块内字段的读取与改写 ─────────────────────────────────────

function unquote(lit) {
  const s = lit.trim();
  if (s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/\\'/g, "'");
  if (s.startsWith('"') && s.endsWith('"')) {
    try { return JSON.parse(s); } catch { return s.slice(1, -1); }
  }
  return s;
}

// 值 → JS 字面量。
// 布尔与数字必须写裸值：autostart: 'false' 在 JS 里是非空字符串 = 真，
// 语义完全反过来（本来要"不自启"的服务，开机反而会被拉起）。
const q = (v) => {
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  const s = String(v);
  return (/['\\]/.test(s) ? JSON.stringify(s) : `'${s}'`);
};

/** 读取块内某个顶层字段的值（只认 6 空格缩进的顶层字段，不碰 env 里的同名键） */
function getField(block, key) {
  const m = block.match(new RegExp(`^      ${key}: (.*),$`, 'm'));
  return m ? unquote(m[1]) : null;
}

/** 读取块内某字段是否存在且为布尔 */
function getBoolField(block, key) {
  const m = block.match(new RegExp(`^      ${key}: (.*),$`, 'm'));
  if (!m) return null;
  const v = unquote(m[1]);
  if (v === 'true') return true;
  if (v === 'false') return false;
  return null;
}

/**
 * 设置块内某顶层字段的值。
 * 字段不存在则插到 anchor 之后；anchor 也没有则插到 script 之后。
 */
function setField(block, key, value) {
  const re = new RegExp(`^(      ${key}: ).*,$`, 'm');
  if (re.test(block)) {
    return { block: block.replace(re, (_, p1) => `${p1}${q(value)},`), ok: true, existed: true };
  }
  for (const anchor of ['cwd', 'script']) {
    const are = new RegExp(`^(      ${anchor}: .*,)$`, 'm');
    if (are.test(block)) {
      return {
        block: block.replace(are, (_, p1) => `${p1}\n      ${key}: ${q(value)},`),
        ok: true,
        existed: false,
      };
    }
  }
  return { block, ok: false, existed: false };
}

/** 移除块内某顶层字段（连行一起去掉，不留空行） */
function removeField(block, key) {
  const re = new RegExp(`^      ${key}: .*,$\\n?`, 'm');
  if (!re.test(block)) return { block, ok: false, existed: false };
  return { block: block.replace(re, ''), ok: true, existed: true };
}

/** 读取块内 env 部分的键 */
function getEnvKeys(block) {
  const m = block.match(/^      env: \{\n([\s\S]*?)^      \},$/m);
  if (!m) return [];
  const keys = [];
  for (const line of m[1].split('\n')) {
    const km = line.match(/^        (\w+):/);
    if (km) keys.push(km[1]);
  }
  return keys;
}

/** 替换块内 env 里某个键的值 */
function setEnvValue(block, key, value) {
  const re = new RegExp(`^(        ${key}: ).*,$`, 'm');
  if (!re.test(block)) return { block, ok: false };
  return { block: block.replace(re, (_, p1) => `${p1}${q(value)},`), ok: true };
}

/** 移除块内 env 里某个键 */
function removeEnvValue(block, key) {
  const re = new RegExp(`^        ${key}: .*,$\\n?`, 'm');
  if (!re.test(block)) return { block, ok: false };
  return { block: block.replace(re, ''), ok: true };
}

/** 块名 */
function getName(block) {
  const m = block.match(/^      name: (.*),$/m);
  return m ? unquote(m[1]) : null;
}

module.exports = {
  splitApps,
  reassemble,
  scanDepths,
  countDelta,
  getField,
  getBoolField,
  setField,
  removeField,
  getEnvKeys,
  setEnvValue,
  removeEnvValue,
  getName,
  unquote,
  q,
};
