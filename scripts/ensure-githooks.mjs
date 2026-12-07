#!/usr/bin/env node
// 装 git hooks：把 core.hooksPath 指向 .githooks/
//
// 用 core.hooksPath 而不是复制文件到 .git/hooks/ —— 切分支、重新 clone 都不会丢。

import { execFileSync } from 'node:child_process';
import { existsSync, chmodSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const HOOKS_DIR = join(ROOT, '.githooks');

if (!existsSync(HOOKS_DIR)) {
  console.error(`✗ 找不到 ${HOOKS_DIR}`);
  process.exit(1);
}

for (const f of readdirSync(HOOKS_DIR)) {
  const full = join(HOOKS_DIR, f);
  try { chmodSync(full, 0o755); } catch { /* ignore */ }
}

try {
  execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: ROOT, stdio: 'inherit' });
} catch (e) {
  console.error('✗ 设置 core.hooksPath 失败：' + e.message);
  process.exit(1);
}

console.log('✓ 已挂上 .githooks/（每次 git commit 会自动跑检查）');
