// 单元测试：不依赖真实 pm2、不碰真实配置。
// 用法: node tests/pm2sync.test.js

const assert = require('assert');
const path = require('path');
const fs = require('fs');

const LIB = path.join(__dirname, '..', 'lib', 'pm2sync');
const cio = require(path.join(LIB, 'config-io.js'));
const { computePlan, renderApp } = require(path.join(LIB, 'sync-core.js'));
const { sanitizeEnv, cleanPathValue } = require(path.join(LIB, 'env-sanitize.js'));
const { resolveRevive } = require(path.join(LIB, 'revive.js'));

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + '\n      ' + e.message); }
}
function section(s) { console.log('\n' + s); }

const HOME = require('os').homedir();
const ECO = path.join(HOME, '.pm2', 'ecosystem.config.cjs');

const wrap = (body) => `// header comment\nmodule.exports = {\n  apps: [\n${body}  ],\n};\n`;
const blk = (name, extra = '') => `    {\n      name: '${name}',\n      script: '/tmp/${name}.js',\n      cwd: '/tmp',\n${extra}      autorestart: true,\n      env: {\n        HOME: '${HOME}',\n      },\n    },\n`;

// ─────────────────────────────────────────────────────────────
section('config-io：块切分与无损性');

t('切出正确的块数', () => {
  const text = wrap(blk('a') + blk('b'));
  const r = cio.splitApps(text);
  assert.strictEqual(r.blocks.length, 2);
});

t('拼回去与原文完全一致（无损）', () => {
  const text = wrap(blk('a') + blk('b'));
  const r = cio.splitApps(text);
  assert.strictEqual(cio.reassemble(r), text);
});

t('模板字符串里含假块结束符时不会误切', () => {
  const tricky = `    {
      name: 'a',
      script: '/tmp/a.js',
      env: {
        SNIPPET: \`line1
    },
    {
      name: 'fake',
      script: '/tmp/fake.js',
    },\`,
      },
    },
`;
  const text = wrap(tricky);
  const r = cio.splitApps(text);
  assert.strictEqual(r.blocks.length, 1, '应只有 1 个真实块');
  assert.strictEqual(cio.getName(r.blocks[0].raw), 'a');
  assert.strictEqual(cio.reassemble(r), text);
});

t('env 值里含 } 和 ] 不会误切', () => {
  const tricky = `    {
      name: 'a',
      script: '/tmp/a.js',
      env: {
        MSG: 'has } and ] and { inside',
      },
    },
`;
  const r = cio.splitApps(wrap(tricky));
  assert.strictEqual(r.blocks.length, 1);
});

t('注释里的括号不参与配对', () => {
  const tricky = `    {
      // 注释里有 } 和 {
      name: 'a',
      script: '/tmp/a.js',
    },
`;
  const r = cio.splitApps(wrap(tricky));
  assert.strictEqual(r.blocks.length, 1);
  assert.strictEqual(cio.getName(r.blocks[0].raw), 'a');
});

// ─────────────────────────────────────────────────────────────
section('config-io：字段读写');

t('getField 读出值', () => {
  const b = blk('a');
  assert.strictEqual(cio.getField(b, 'script'), '/tmp/a.js');
  assert.strictEqual(cio.getField(b, 'cwd'), '/tmp');
});

t('getField 读不存在的字段返回 null', () => {
  assert.strictEqual(cio.getField(blk('a'), 'interpreter'), null);
});

t('setField 改写已有字段', () => {
  const r = cio.setField(blk('a'), 'script', '/new/path.js');
  assert.ok(r.ok);
  assert.strictEqual(cio.getField(r.block, 'script'), '/new/path.js');
});

t('setField 插入新字段到 cwd 之后', () => {
  const r = cio.setField(blk('a'), 'autostart', false);
  assert.ok(r.ok);
  assert.strictEqual(cio.getBoolField(r.block, 'autostart'), false);
  const lines = r.block.split('\n').filter((l) => /^      \w+:/.test(l)).map((l) => l.match(/^      (\w+):/)[1]);
  assert.ok(lines.indexOf('autostart') === lines.indexOf('cwd') + 1, `顺序错：${lines.join('→')}`);
});

t('布尔值写成裸字面量（不是引号字符串）', () => {
  const r = cio.setField(blk('a'), 'autostart', false);
  // 'false' 在 JS 里是非空字符串 = 真，语义会反
  assert.ok(r.block.includes('autostart: false,'), '应写裸 false');
  assert.ok(!r.block.includes("autostart: 'false'"), '不能加引号');
});

t('removeField 移除字段且不留空行', () => {
  const withAuto = cio.setField(blk('a'), 'autostart', false).block;
  const r = cio.removeField(withAuto, 'autostart');
  assert.ok(r.ok);
  assert.strictEqual(cio.getBoolField(r.block, 'autostart'), null);
  assert.ok(!r.block.includes('autostart'));
});

t('值里含单引号时正确转义', () => {
  const r = cio.setField(blk('a'), 'script', "/tmp/it's.js");
  assert.strictEqual(cio.getField(r.block, 'script'), "/tmp/it's.js");
});

// ─────────────────────────────────────────────────────────────
section('env-sanitize：键名与值双重清洗');

t('按 key 前缀剔除会话变量', () => {
  const { env } = sanitizeEnv({ DOUBAO_X: '1', CUA_Y: '2', GOOD: '3' }, {});
  assert.ok(!('DOUBAO_X' in env));
  assert.ok(!('CUA_Y' in env));
  assert.strictEqual(env.GOOD, '3');
});

t('剔除会话标识类变量', () => {
  const { env } = sanitizeEnv({ CLAUDE_SESSION_ID: 'abc', PENDING_TELEMETRY_DIR: '/x' }, {});
  assert.ok(!('CLAUDE_SESSION_ID' in env));
  assert.ok(!('PENDING_TELEMETRY_DIR' in env));
});

t('cleanPath 剔除 PATH 里的工具 shim 目录', () => {
  const p = '/Applications/WorkBuddy AI.app/Contents/Resources/app.asar.unpacked/cli/vendor/shim/safe-bin:/usr/local/bin:/usr/bin';
  const r = cleanPathValue(p);
  assert.ok(!r.value.includes('WorkBuddy'), 'shim 应被剔除');
  assert.ok(r.value.includes('/usr/bin'));
  assert.ok(r.changed);
});

t('cleanPath 保留用户自己的路径', () => {
  const p = `${HOME}/.nvm/current/bin:/opt/homebrew/bin:/usr/bin`;
  const r = cleanPathValue(p);
  assert.strictEqual(r.value, p);
  assert.ok(!r.changed);
});

t('cleanPath=false 时不动 PATH', () => {
  const p = '/Applications/WorkBuddy AI.app/Contents/Resources/app.asar.unpacked/cli/vendor/shim/safe-bin:/usr/bin';
  const { env } = sanitizeEnv({ PATH: p }, { cleanPath: false });
  assert.strictEqual(env.PATH, p);
});

t('cleanValues 剔除指向工具目录的变量值', () => {
  const { env } = sanitizeEnv(
    { PENDING_TELEMETRY_DIR: `${HOME}/Library/Application Support/WorkBuddy/pending-telemetry`, OK: '/tmp' },
    { cleanValues: true }
  );
  assert.ok(!('PENDING_TELEMETRY_DIR' in env));
  assert.strictEqual(env.OK, '/tmp');
});

t('keepNames 里的变量原样保留', () => {
  const { env } = sanitizeEnv({ MYAPP: 'keepme' }, { keepNames: new Set(['MYAPP']) });
  assert.strictEqual(env.MYAPP, 'keepme');
});

// ─────────────────────────────────────────────────────────────
section('sync-core：对齐规则');

const liveOnline = (name) => ({ name, pm2_env: { status: 'online', pm_exec_path: `/tmp/${name}.js`, pm_cwd: '/tmp', env: {} } });
const liveStopped = (name) => ({ name, pm2_env: { status: 'stopped', pm_exec_path: `/tmp/${name}.js`, pm_cwd: '/tmp', env: {} } });

t('stopped 的应用被标上 autostart:false', () => {
  const r = cio.splitApps(wrap(blk('a')));
  const plan = computePlan(r.blocks, [liveStopped('a')]);
  assert.strictEqual(plan.changed.length, 1);
  assert.strictEqual(cio.getBoolField(plan.kept[0].raw, 'autostart'), false);
});

t('online 的应用去掉 autostart:false', () => {
  const withAuto = cio.setField(blk('a'), 'autostart', false).block;
  const r = cio.splitApps(wrap(withAuto));
  const plan = computePlan(r.blocks, [liveOnline('a')]);
  assert.strictEqual(cio.getBoolField(plan.kept[0].raw, 'autostart'), null);
});

t('errored 不改 autostart（崩溃不算手动 stop）', () => {
  const r = cio.splitApps(wrap(blk('a')));
  const live = [{ name: 'a', pm2_env: { status: 'errored', pm_exec_path: '/tmp/a.js', pm_cwd: '/tmp', env: {} } }];
  const plan = computePlan(r.blocks, live);
  assert.strictEqual(cio.getBoolField(plan.kept[0].raw, 'autostart'), null);
  assert.strictEqual(plan.unstable.length, 1);
});

t('运行时不存在的应用被移除', () => {
  const r = cio.splitApps(wrap(blk('a') + blk('b')));
  const plan = computePlan(r.blocks, [liveOnline('a')]);
  assert.deepStrictEqual(plan.removed, ['b']);
  assert.strictEqual(plan.kept.length, 1);
});

t('新增：online 且配置里没有 → 进配置', () => {
  const r = cio.splitApps(wrap(blk('a')));
  const plan = computePlan(r.blocks, [liveOnline('a'), liveOnline('newbie')]);
  assert.deepStrictEqual(plan.added, ['newbie']);
});

t('新增：stopped 且配置里没有 → 不进配置', () => {
  const r = cio.splitApps(wrap(blk('a')));
  const plan = computePlan(r.blocks, [liveOnline('a'), liveStopped('crashed')]);
  assert.deepStrictEqual(plan.added, []);
  assert.strictEqual(plan.notDeclared.length, 1);
});

t('script 路径漂移会被对齐', () => {
  const r = cio.splitApps(wrap(blk('a')));
  const live = [{ name: 'a', pm2_env: { status: 'online', pm_exec_path: '/new/a.js', pm_cwd: '/tmp', env: {} } }];
  const plan = computePlan(r.blocks, live);
  assert.strictEqual(cio.getField(plan.kept[0].raw, 'script'), '/new/a.js');
});

t('渲染新块时 env 已清洗', () => {
  const e = {
    status: 'online', pm_exec_path: '/tmp/x.js', pm_cwd: '/tmp',
    env: {
      GOOD: 'yes',
      DOUBAO_BAD: 'no',
      PATH: '/Applications/WorkBuddy AI.app/Contents/Resources/app.asar.unpacked/cli/vendor/shim/safe-bin:/usr/bin',
    },
  };
  const raw = renderApp('x', e);
  assert.ok(!raw.includes('DOUBAO_BAD'), '会话变量不该进配置');
  assert.ok(!raw.includes('WorkBuddy'), '工具 shim 不该进 PATH');
  assert.ok(raw.includes('/usr/bin'));
});

// ─────────────────────────────────────────────────────────────
section('端到端：配置文本往返');

t('改动后可被 require 解析', () => {
  const text = wrap(blk('a') + blk('b'));
  const r = cio.splitApps(text);
  const plan = computePlan(r.blocks, [liveStopped('a'), liveOnline('b')]);
  let out = r.head;
  for (const bb of plan.kept) out += (bb.gapBefore || '') + bb.raw;
  out += r.trailingGap + r.tail;
  const tmp = path.join(require('os').tmpdir(), 'pm2sync-e2e.cjs');
  fs.writeFileSync(tmp, out);
  const cfg = require(tmp);
  assert.strictEqual(cfg.apps.length, 2);
  assert.strictEqual(cfg.apps.find((a) => a.name === 'a').autostart, false);
  fs.unlinkSync(tmp);
});

t('写出的配置里 autostart 是布尔而不是字符串', () => {
  const text = wrap(blk('a'));
  const r = cio.splitApps(text);
  const plan = computePlan(r.blocks, [liveStopped('a')]);
  let out = r.head;
  for (const bb of plan.kept) out += (bb.gapBefore || '') + bb.raw;
  out += r.trailingGap + r.tail;
  const tmp = path.join(require('os').tmpdir(), 'pm2sync-bool.cjs');
  fs.writeFileSync(tmp, out);
  const cfg = require(tmp);
  assert.strictEqual(typeof cfg.apps[0].autostart, 'boolean', '必须是布尔');
  fs.unlinkSync(tmp);
});

// ─────────────────────────────────────────────────────────────
section('revive：认出被 autostart:false 拦住的目标');

const liveP = (id, name, status, autostart) => ({
  pm_id: id,
  name,
  pm2_env: { status, autostart },
});
const liveMix = [
  liveP(0, 'a', 'stopped', false),
  liveP(1, 'b', 'online', false),
  liveP(2, 'c', 'stopped', true),
  liveP(3, 'd', 'stopped', false),
];
const revive = (argv, extra = {}) =>
  resolveRevive({ argv, live: liveMix, ecoPath: ECO, ecoNames: ['a', 'b', 'c', 'd'], ...extra }).names;

t('按 id 点名，只回被拦住的', () => {
  assert.deepStrictEqual(revive(['start', '0']), ['a']);
});

t('多个 id 一起点名', () => {
  assert.deepStrictEqual(revive(['start', '0', '1', '2', '3']), ['a', 'd']);
});

t('按名字 start / restart 同样认', () => {
  assert.deepStrictEqual(revive(['start', 'd']), ['d']);
  assert.deepStrictEqual(revive(['restart', 'a']), ['a']);
});

t('all 只拉被拦住的 stopped', () => {
  assert.deepStrictEqual(revive(['start', 'all']), ['a', 'd']);
});

t('只拉点名的，不连带别的停用项', () => {
  assert.deepStrictEqual(revive(['start', '0']), ['a']);
  assert.ok(!revive(['start', '0']).includes('d'));
});

t('不是 start / restart 不碰', () => {
  assert.deepStrictEqual(revive(['stop', '0']), []);
  assert.deepStrictEqual(revive(['delete', '0']), []);
  assert.deepStrictEqual(revive(['save']), []);
});

t('online 和 autostart 不为 false 的都不动', () => {
  assert.deepStrictEqual(revive(['start', 'b']), []);
  assert.deepStrictEqual(revive(['start', '2']), []);
});

t('errored 且被 autostart:false 关住的也能拉回', () => {
  const live = [...liveMix, liveP(4, 'e', 'errored', false)];
  assert.deepStrictEqual(
    resolveRevive({ argv: ['start', '4'], live, ecoPath: ECO, ecoNames: ['a', 'b', 'c', 'd', 'e'] }).names,
    ['e']
  );
});

t('选项带值时不在选项值里猜 id', () => {
  assert.deepStrictEqual(revive(['start', '--watch-delay', '0']), []);
});

t('认不得的选项整条放弃', () => {
  assert.deepStrictEqual(revive(['start', '0', '--some-unknown-flag']), []);
});

t('ecosystem --only 点名才拉', () => {
  assert.deepStrictEqual(revive(['start', ECO, '--only', 'a,c']), ['a']);
  assert.deepStrictEqual(revive(['start', ECO, '--only=a,d']), ['a', 'd']);
});

t('ecosystem 全量 start 不扩大意图', () => {
  assert.deepStrictEqual(revive(['start', ECO]), []);
});

console.log(`\n通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
