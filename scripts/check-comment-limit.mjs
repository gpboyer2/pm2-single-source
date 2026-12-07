#!/usr/bin/env node
// 注释块行数检查。
//
// 为什么管这个：注释写成散文，代码就变成"注释在讲另一个故事"。
// 约定：
//   文件头 ≤12 行
//   函数注释 ≤8 行
//   普通行内注释 ≤3 行
//
// 规则：只写「作用」不写「为什么」——「为什么」该写进提交信息或设计文档，
// 而不是钉在代码旁边变成陈迹。

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SKIP_DIRS = new Set(['.git', 'node_modules']);
const CODE_EXT = new Set(['.js', '.mjs', '.cjs']);

const HEAD_MAX = 12;
const FUNC_MAX = 8;
const INLINE_MAX = 3;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (CODE_EXT.has(extname(name))) out.push(full);
  }
  return out;
}

const findings = [];

for (const f of walk(ROOT)) {
  const rel = relative(ROOT, f);
  const lines = readFileSync(f, 'utf8').split('\n');

  // 收集连续注释块
  let i = 0;
  let blockStart = -1;
  let blockLen = 0;
  let prevWasComment = false;

  for (i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    const isComment = t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.startsWith('*/');

    if (isComment) {
      if (!prevWasComment) { blockStart = i + 1; blockLen = 1; }
      else blockLen++;
    } else if (prevWasComment) {
      // 块结束，判定归属
      const isFileHead = blockStart <= 2;
      const max = isFileHead ? HEAD_MAX : FUNC_MAX;
      if (blockLen > max) {
        findings.push({ rel, line: blockStart, len: blockLen, max, kind: isFileHead ? '文件头' : '注释块' });
      }
      prevWasComment = false;
      blockLen = 0;
      continue;
    }
    prevWasComment = isComment;
  }
}

if (findings.length) {
  console.error('✗ 注释过长：\n');
  for (const f of findings) {
    console.error(`  ${f.rel}:${f.line}  ${f.kind} ${f.len} 行（上限 ${f.max}）`);
  }
  console.error('\n注释写作用，不写为什么。');
  process.exit(1);
}

console.log('✓ 注释长度合规');
