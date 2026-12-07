#!/usr/bin/env node
// 提交前检查：有没有把不该进仓库的东西带进来。
//
// 三类：
//   1. 密钥 —— token / secret / api key 之类看着像真凭据的值
//   2. 本机绝对路径 —— /Users/<某人>/ 这样的路径进了仓库，别人 clone 下来就是错的
//   3. 私钥文件 —— PEM 头
//
// 目的不是"扫得全"，而是"挡住手滑"。真要发布密钥，得先改代码里的硬编码。

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const SKIP_DIRS = new Set(['.git', 'node_modules', '.DS_Store']);
const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.sh', '.md', '.json', '.yml', '.yaml', '.txt', '']);

// ── 1. 密钥 ──────────────────────────────────────────────────
// 只匹配"赋值给像密钥的变量名，且值不像占位符"。宁可漏，不可误伤。
const SECRET_PATTERNS = [
  { re: /\b(api[_-]?key|api[_-]?secret|access[_-]?key|secret[_-]?key|auth[_-]?token|password|passwd)\b\s*[:=]\s*['"][A-Za-z0-9_\-+/=]{16,}['"]/gi, why: '疑似密钥字面量' },
  { re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, why: 'GitHub token' },
  { re: /\bsk-[A-Za-z0-9]{20,}\b/g, why: 'OpenAI 风格密钥' },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, why: 'AWS Access Key' },
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, why: '私钥' },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g, why: 'Slack token' },
];

// ── 2. 本机绝对路径 ─────────────────────────────────────────
// 仓库里不该出现任何具体用户的家目录路径 —— 别人 clone 下来就是错的。
const HOME_PATH = /\/Users\/[A-Za-z0-9._-]+\//g;
// 例外：文档里举例用的路径（如 /path/to/）不算。
const HOME_PATH_ALLOW = /\/Users\/(example|your-username|username)\//g;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (TEXT_EXT.has(extname(name))) out.push(full);
  }
  return out;
}

const files = walk(ROOT);
const findings = [];

for (const f of files) {
  const rel = relative(ROOT, f);
  let text;
  try {
    text = readFileSync(f, 'utf8');
  } catch {
    continue;
  }
  const lines = text.split('\n');

  lines.forEach((line, i) => {
    // 跳过注释里举的假例子
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) {
      const m = trimmed.match(HOME_PATH);
      if (m && !HOME_PATH_ALLOW.test(trimmed)) {
        // 注释里也可能藏路径，但文档示例允许 /Users/example/
        if (!/example|your-|<.*>/.test(trimmed)) {
          findings.push({ rel, line: i + 1, why: '注释里的本机绝对路径', text: trimmed.slice(0, 100) });
        }
      }
      return;
    }

    for (const p of SECRET_PATTERNS) {
      p.re.lastIndex = 0;
      const m = p.re.exec(line);
      if (!m) continue;
      // 占位符不算
      const val = m[0];
      if (/xxx|your|<.*>|\.\.\.|example|placeholder|CHANGE_ME|REPLACE/i.test(val)) continue;
      findings.push({ rel, line: i + 1, why: p.why, text: trimmed.slice(0, 100) });
    }

    HOME_PATH.lastIndex = 0;
    const hm = HOME_PATH.exec(line);
    if (hm && !HOME_PATH_ALLOW.test(line)) {
      if (!/example|your-|<.*>|\$\{HOME\}|\$HOME|~/.test(line)) {
        findings.push({ rel, line: i + 1, why: '本机绝对路径', text: trimmed.slice(0, 100) });
      }
    }
  });
}

if (findings.length) {
  console.error('✗ 检出不该进仓库的内容：\n');
  for (const f of findings) {
    console.error(`  ${f.rel}:${f.line}  ${f.why}`);
    console.error(`      ${f.text}`);
  }
  console.error('\n改掉再提交。路径请用 $HOME 或相对路径；密钥请改成从环境变量读。');
  process.exit(1);
}

console.log(`✓ 秘密扫描通过（${files.length} 个文件）`);
