// 路径与运行时约定：所有"跟本机相关"的取值集中在这里。
//
// 为什么要单独一个模块：
//   散落在各处的硬编码路径（用户名、nvm 路径、pm2 安装路径）是这套东西
//   没法被别人用的头号原因。集中一处之后，换机器只改这一个文件。
//
// 覆盖顺序（后者覆盖前者）：
//   1. 本文件里的默认值
//   2. 环境变量 PM2SYNC_HOME / PM2SYNC_PM2_BIN / PM2SYNC_NODE_BIN / PM2SYNC_PM2_HOME
//   3. 自动探测（nvm current、which pm2）

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const HOME = os.homedir();

/** 探测 nvm 的 current 节点（pm2 常装在这里） */
function detectNvmNode() {
  const cands = [
    process.env.PM2SYNC_NODE_BIN,
    path.join(HOME, '.nvm/current/bin/node'),
    path.join(HOME, '.nvm/versions/node', process.version.replace(/^v/, ''), 'bin/node'),
  ];
  for (const c of cands) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

/** 探测 pm2 入口 */
function detectPm2() {
  const cands = [
    process.env.PM2SYNC_PM2_BIN,
    path.join(HOME, '.nvm/current/lib/node_modules/pm2/bin/pm2'),
  ];
  for (const c of cands) {
    if (c && fs.existsSync(c)) return c;
  }
  // 退而求其次：在 PATH 里找
  try {
    const which = execFileSync('/usr/bin/which', ['pm2'], { encoding: 'utf8' }).trim();
    if (which && fs.existsSync(which)) return which;
  } catch { /* 没装 pm2 */ }
  return null;
}

/** pm2 的 home（默认 ~/.pm2） */
function detectPm2Home() {
  return process.env.PM2SYNC_PM2_HOME || path.join(HOME, '.pm2');
}

const PM2_HOME_DIR = detectPm2Home();
const NODE_BIN = detectNvmNode() || process.execPath;
const PM2_BIN = detectPm2();

/** 真源配置文件 */
const ECO_CONFIG = path.join(PM2_HOME_DIR, 'ecosystem.config.cjs');
/** 历史备份目录 */
const HISTORY_DIR = path.join(PM2_HOME_DIR, 'history');
/** 开机日志 */
const BOOT_LOG = path.join(PM2_HOME_DIR, 'boot.log');

/** 安装根：所有文件只落这一份。~/.local/share/pm2-single-source */
const PREFIX = process.env.PM2SYNC_PREFIX || path.join(HOME, '.local');
const INSTALL_ROOT = process.env.PM2SYNC_HOME
  || path.join(PREFIX, 'share/pm2-single-source');
/** PATH 里可见的入口目录（只放软链接） */
const USER_BIN_DIR = path.join(PREFIX, 'bin');
/** 库目录 */
const USER_LIB_DIR = path.join(INSTALL_ROOT, 'lib/pm2sync');

module.exports = {
  HOME,
  NODE_BIN,
  PM2_BIN,
  PM2_HOME: PM2_HOME_DIR,
  ECO_CONFIG,
  HISTORY_DIR,
  BOOT_LOG,
  PREFIX,
  INSTALL_ROOT,
  USER_BIN_DIR,
  USER_LIB_DIR,
  detectNvmNode,
  detectPm2,
};
