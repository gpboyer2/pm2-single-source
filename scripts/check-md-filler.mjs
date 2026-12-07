#!/usr/bin/env node
// md 里的 AI 套话检查。
//
// 判据：这些词删掉之后句子意思不变的，就是填充词。
// 「此外」「至关重要」「显著提升」「值得注意的是」这类词 ——
// 去掉它，读者拿到的信息一个字不少。

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SKIP_DIRS = new Set(['.git', 'node_modules']);

// 套话词表：命中即提示
const FILLERS = [
  '至关重要', '显著提升', '极大提升', '值得注意的是', '不言而喻', '综上所述',
  '众所周知', '深入探讨', '全面解析', '详细阐述', '本文将', '让我们一起',
  '希望本文', '总而言之', '换句话说', '更重要的是', '不仅仅是', '赋能',
  '打通', '闭环', '抓手', '组合拳', '降本增效', '护城河', '全方位',
  '极大地', '完美地', '轻松地', '有效地提升', '具有重要意义',
];

// 英文套话
const FILLERS_EN = [
  'In conclusion', 'It is worth noting that', 'delve into', 'leverage',
  'seamlessly', 'robustly', 'game-changer', 'best-in-class', 'cutting-edge',
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (extname(name) === '.md') out.push(full);
  }
  return out;
}

const findings = [];

for (const f of walk(ROOT)) {
  const rel = relative(ROOT, f);
  const lines = readFileSync(f, 'utf8').split('\n');
  lines.forEach((line, i) => {
    // 代码块里不算
    if (/^\s*```/.test(line)) return;
    for (const w of FILLERS) {
      if (line.includes(w)) findings.push({ rel, line: i + 1, word: w, text: line.trim().slice(0, 80) });
    }
    for (const w of FILLERS_EN) {
      if (line.includes(w)) findings.push({ rel, line: i + 1, word: w, text: line.trim().slice(0, 80) });
    }
  });
}

if (findings.length) {
  console.error('✗ md 里混进了套话：\n');
  for (const f of findings) {
    console.error(`  ${f.rel}:${f.line}  「${f.word}」`);
    console.error(`      ${f.text}`);
  }
  console.error('\n删掉它，句子意思不变。');
  process.exit(1);
}

console.log('✓ md 无套话');
