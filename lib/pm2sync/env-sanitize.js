// 环境变量清洗：把 AI 工具/会话注入的痕迹从运行时 env 里剥掉。
//
// 为什么要清洗"值"而不只是"键名"：
//   只按 key 前缀过滤（DOUBAO_*、CUA_* 等）会漏掉两类更隐蔽的污染：
//     1. PATH 里塞进 AI 工具的 shim 目录（如 WorkBuddy 的 safe-bin，含 rm/rmdir/unlink）
//     2. 值本身指向工具目录（如 PENDING_TELEMETRY_DIR 指向工具的 pending-telemetry）
//   这两类都"看起来像正常 PATH 项"，靠 key 名过滤根本抓不到。
//
// 原则：只删"能确证是工具注入"的部分，绝不碰用户自己配的路径。
//   判定依据是路径片段的精确匹配，而不是模糊包含 —— 宁可漏，不可错删用户路径。
//
// 工具目录清单可由用户扩充：环境变量 PM2SYNC_POISON_PATHS（冒号分隔）。

const os = require('os');
const path = require('path');

const HOME = os.homedir();

// ── 常见的 AI 工具注入目录（相对 HOME 展开）──────────────────
// 这些是各家的 CLI 往 PATH 里塞的 shim / bin 目录。
const RELATIVE_POISON_DIRS = [
  '.workbuddy-ai/binaries/node/cli-connector-packages/bin',
  '.workbuddy/binaries/node/cli-connector-packages/bin',
  '.meituan-catpaw/bin',
  '.mimocode/bin',
  '.catpawai/bin',
  '.codebuddy/bin',
  '.codeium/windsurf/bin',
];

// ── 应用包内的 shim 目录（绝对路径，形如 /Applications/X.app/...）────
// 这些路径里含应用名，跨机器不一定成立，按"包含 app.asar.unpacked/cli/vendor/shim/safe-bin"
// 这一稳定片段来识别。
const APP_SHIM_MARKERS = [
  'app.asar.unpacked/cli/vendor/shim/safe-bin',
];

// ── 值里必须剔除的路径片段 ──────────────────────────────────
const VALUE_POISON_DIRS = [
  '.workbuddy-ai/',
  '.workbuddy/',
  '.meituan-catpaw/',
  '.mimocode/',
  '.catpawai/',
  '.codebuddy/',
  '.codeium/windsurf/',
];

// ── 按 key 名剔除 ───────────────────────────────────────────
const DROP_PREFIXES = [
  'DOUBAO_', 'CUA_', 'NPM_CONFIG_', 'MCP_', 'LARKSUITE_', 'CLI_', 'CODEBUDDY_', 'WORKBUDDY_',
  'WECOM_', 'VSCODE_', 'GALILEO_', 'ACC_PRODUCT_', 'CLIENT_INFO_', 'SANDBOX_',
  'TENCENT_DOCS_', 'DSH_', 'PYTHON', 'INSTALL_', 'CURRENT_', 'SOURCE_', 'TARGET_', 'npm_',
];

const DROP_EXACT = new Set([
  'NODE_OPTIONS', 'NODE_PATH', 'NODE', 'ELECTRON_RUN_AS_NODE', 'BASH_ENV', 'NODE_EXTRA_CA_CERTS',
  'TRACEPARENT', 'BAGGAGE', 'GENIE_TRASH_DIR', 'UPDATE_VERSION', 'NEW_APP_PATH', 'BACKUP_APP_PATH',
  'APPLE_SUPPRESS_DEVELOPER_TOOL_POPUP', 'SECURITYSESSIONID', 'LaunchInstanceID',
  'MACH_PORT_RENDEZVOUS_PEER_VALDATION', 'unique_id', 'editor_sdk_port', 'VIPSHOME', 'FPATH',
  'PAGER', 'MANPAGER', 'AWS_PAGER', 'HGPAGER', 'SYSTEMD_PAGER', 'LESSHISTFILE', 'COLORTERM',
  'COLOR', 'EDITOR', 'INIT_CWD', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION', 'COMMAND_MODE',
  'XPC_FLAGS', 'XPC_SERVICE_NAME', '__CF_USER_TEXT_ENCODING', '__CFBundleIdentifier',
  'SSH_AUTH_SOCK', 'MallocNanoZone', 'DISABLE_AUTOUPDATER', 'DISABLE_TELEMETRY',
  'PM2_JSON_PROCESSING', 'PM2_USAGE', 'PM2_HOME', 'updateEnv', 'HISTFILE', 'HISTSIZE',
  'INPUTRC', 'SAVEHIST', 'PROMPT_COMMAND', 'PS2', 'PS3', 'PS4', 'SHLVL', '_', 'PWD', 'OLDPWD',
  'TERM_SESSION_ID', 'TERM', 'PENG_SHELL_COMMON_ENV_LOADED', 'PENG_SHELL_COMMON_INTERACTIVE_LOADED',
  'MARKET_DATUM_ENV_FILE', 'NO_COLOR',
  // 会话标识类：值本身是会话 UUID，属于"这次会话"的痕迹
  'CLAUDE_SESSION_ID', 'CLAUDE_PROJECT_DIR', 'PENDING_TELEMETRY_DIR', 'CODEBUDDY_SESSION_ID',
]);

/** 追加用户自定义的有毒路径（PM2SYNC_POISON_PATHS，冒号分隔） */
function extraPoisonPaths() {
  const raw = process.env.PM2SYNC_POISON_PATHS || '';
  return raw.split(':').map((s) => s.trim()).filter(Boolean);
}

/** 某段 PATH 是否属于工具注入目录 */
function isPoisonPathSegment(seg) {
  if (!seg) return true;
  const abs = seg.startsWith('/') ? seg : path.join(HOME, seg);
  for (const rel of RELATIVE_POISON_DIRS) {
    if (abs === path.join(HOME, rel)) return true;
  }
  for (const marker of APP_SHIM_MARKERS) {
    if (abs.includes(marker)) return true;
  }
  for (const extra of extraPoisonPaths()) {
    if (abs === extra || abs.endsWith(extra)) return true;
  }
  return false;
}

/** PATH 自身是特例：保留它的结构，只剔掉有毒片段 */
function cleanPathValue(value) {
  if (typeof value !== 'string') return { value, changed: false };
  const parts = value.split(':');
  const kept = parts.filter((p) => !isPoisonPathSegment(p));
  return { value: kept.join(':'), changed: kept.length !== parts.length };
}

/** 某个值是否指向工具目录 */
function isPoisonValue(value) {
  if (typeof value !== 'string') return false;
  for (const rel of VALUE_POISON_DIRS) {
    if (value.includes(path.join(HOME, rel))) return true;
  }
  for (const extra of extraPoisonPaths()) {
    if (value.includes(extra)) return true;
  }
  return false;
}

/**
 * 清洗一份 env。
 * @param {object} env 原始 env
 * @param {object} opts
 * @param {Set<string>} opts.keepNames 保留原值不洗的变量名
 * @param {boolean} opts.cleanPath 是否清洗 PATH
 * @param {boolean} opts.cleanValues 是否清洗值里的工具路径
 */
function sanitizeEnv(env, opts = {}) {
  const { keepNames = new Set(), cleanPath = false, cleanValues = false } = opts;
  const out = {};
  const dropped = [];
  const changed = [];

  for (const [k, v] of Object.entries(env || {})) {
    if (typeof v !== 'string') { dropped.push(k); continue; }
    if (keepNames.has(k)) { out[k] = v; continue; }
    if (DROP_EXACT.has(k)) { dropped.push(k); continue; }
    if (DROP_PREFIXES.some((p) => k.startsWith(p))) { dropped.push(k); continue; }

    if (k === 'PATH' || k === 'Path') {
      if (!cleanPath) { out[k] = v; continue; }
      const r = cleanPathValue(v);
      out[k] = r.value;
      if (r.changed) changed.push(k);
      continue;
    }

    if (cleanValues && isPoisonValue(v)) { dropped.push(k); continue; }

    out[k] = v;
  }

  return { env: out, dropped, changed };
}

module.exports = {
  sanitizeEnv,
  cleanPathValue,
  isPoisonValue,
  isPoisonPathSegment,
  RELATIVE_POISON_DIRS,
  APP_SHIM_MARKERS,
  VALUE_POISON_DIRS,
  DROP_PREFIXES,
  DROP_EXACT,
  HOME,
};
