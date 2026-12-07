#!/usr/bin/env node
// 目录合规检查：文件是否都落在 docs/agents/LAYOUT.md 登记的范围内。
//
// 目的：仓库结构不随每次改动漂移。新增目录必须先在 LAYOUT.md 登记。

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SKIP_DIRS = new Set(['.git', 'node_modules']);
const SKIP_FILES = new Set(['.gitignore', 'LICENSE', 'README.md', 'README.en.md', 'CONTRIBUTING.md', 'HANDOVER.md']);

// LAYOUT.md 里登记过的顶层目录
const REGISTERED_DIRS = ['bin', 'lib', 'tests', 'docs', 'scripts', '.githooks', '.github'];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const findings = [];

for (const f of walk(ROOT)) {
  const rel = relative(ROOT, f);
  if (rel.startsWith('.')) continue;         // 顶层隐藏文件/目录放行
  if (SKIP_FILES.has(rel)) continue;
  const top = rel.split('/')[0];
  if (!REGISTERED_DIRS.includes(top)) {
    findings.push({ rel, why: `顶层目录「${top}」未在 LAYOUT.md 登记` });
  }
}

// LAYOUT.md 里写了但目录不存在 —— 说明文档过期了
const layoutPath = join(ROOT, 'docs/agents/LAYOUT.md');
if (readFileSync(layoutPath, 'utf8')) {
  for (const d of REGISTERED_DIRS) {
    if (d.startsWith('.')) continue;
    if (!exists(join(ROOT, d))) findings.push({ rel: `docs/agents/LAYOUT.md`, why: `登记了「${d}」但目录不存在` });
  }
}

function exists(p) {
  try { statSync(p); return true; } catch { return false; }
}

if (findings.length) {
  console.error('✗ 目录不合规：\n');
  for (const f of findings) console.error(`  ${f.rel}  ${f.why}`);
  console.error('\n先在 docs/agents/LAYOUT.md 登记，再放文件。');
  process.exit(1);
}

console.log('✓ 目录合规');
