#!/usr/bin/env node
// 报告当前安装的版本与位置。
//
// 为什么要有这个：安装的代码和仓库的代码是两份，一旦漂移就没人知道
// 跑的是哪一版。这个命令把"装在哪、什么版本、和仓库差多少"一次说清。

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const { load, LIB_DIR } = require('./_lib.js');
const P = load('paths.js');

function readVersion() {
  // 优先看安装根的 VERSION
  const v = path.join(P.INSTALL_ROOT, 'share/VERSION');
  if (fs.existsSync(v)) {
    try { return fs.readFileSync(v, 'utf8').trim(); } catch { /* ignore */ }
  }
  return null;
}

function repoVersion() {
  const repo = path.join(__dirname, '..');
  if (!fs.existsSync(path.join(repo, '.git'))) return null;
  try {
    return execFileSync('git', ['-C', repo, 'describe', '--tags', '--always', '--dirty'],
      { encoding: 'utf8' }).trim();
  } catch { return null; }
}

console.log('安装根：' + P.INSTALL_ROOT);
console.log('库目录：' + (LIB_DIR || '(找不到)'));
console.log('真源配置：' + P.ECO_CONFIG);
console.log('pm2：' + (P.PM2_BIN || '(找不到)'));
console.log('node：' + P.NODE_BIN);
console.log('已装版本：' + (readVersion() || '(未标记)'));
console.log('仓库版本：' + (repoVersion() || '(不是 git 仓库)'));
