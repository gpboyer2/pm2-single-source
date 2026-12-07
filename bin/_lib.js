// 定位库目录。只做这一件事，全项目共用。
//
// 为什么单独一个文件：bin/ 里的脚本要先找到 lib/pm2sync/ 才能加载 paths.js，
// 而 paths.js 又住在 lib/pm2sync/ 里 —— 鸡生蛋问题必须有个最底层的破局点。
//
// 查找顺序：
//   1. 仓库内的 ../lib/pm2sync（开发时直接跑仓库里的脚本）
//   2. 安装根的 lib/pm2sync（装好后跑 ~/.local/bin 里的软链接）
//   3. PM2SYNC_LIB_DIR 环境变量（特殊情况兜底）

const fs = require('fs');
const os = require('os');
const path = require('path');

const CANDIDATES = [
  path.join(__dirname, '..', 'lib/pm2sync'),
  path.join(
    process.env.PM2SYNC_PREFIX || path.join(os.homedir(), '.local'),
    'share/pm2-single-source/lib/pm2sync'
  ),
];

if (process.env.PM2SYNC_LIB_DIR) {
  CANDIDATES.unshift(process.env.PM2SYNC_LIB_DIR);
}

const LIB_DIR = CANDIDATES.find((d) => fs.existsSync(path.join(d, 'paths.js'))) || null;

/** 加载一个库文件；找不到就抛，调用方不必自己判空 */
function load(name) {
  if (!LIB_DIR) {
    throw new Error(
      `找不到库目录。装一次：./bin/install.sh\n（找过：${CANDIDATES.join(', ')}）`
    );
  }
  return require(path.join(LIB_DIR, name));
}

module.exports = { LIB_DIR, load };
