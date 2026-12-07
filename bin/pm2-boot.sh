#!/bin/bash
# PM2 开机启动 —— 由 ~/Library/LaunchAgents/pm2.peng.plist 在登录时调用
#
# 唯一真源：~/.pm2/ecosystem.config.cjs（手写）。文件里有什么就起什么，别处不再有名单。
#
# 为什么不用 pm2 resurrect：
#   pm2 收到 SIGTERM 时无条件 dumpProcessList 再删进程（Daemon.js:340 起），竞态下正在
#   退出的进程会被记成 stopped；resurrect 照办，于是"明明一直是开的"服务起不来。
#   更根本的是：一旦依赖快照，运行时状态就成了第二套事实，配置文件永远追不上它。
#   这里只认文件 —— 全量 start，起不来看日志，不再靠快照兜底。
#
# 手动验证（不用重启电脑）：
#   PM2进程守护
# 一致性巡检：
#   pm2巡检
#
# 注意：不要重跑 pm2 startup，它会把 plist 启动项改回 /bin/sh -c，覆盖指向本脚本的配置。

set -u

# ── 路径（可被环境变量覆盖）──────────────────────────────────
# PREFIX 是 ~/.local 这一层；node 与 pm2 默认在 ~/.nvm/current 下。
PREFIX="${PM2SYNC_PREFIX:-$HOME/.local}"
NODE="${PM2SYNC_NODE_BIN:-$HOME/.nvm/current/bin/node}"
[ -x "$NODE" ] || NODE="$(command -v node 2>/dev/null)"
PM2="${PM2SYNC_PM2_BIN:-$HOME/.nvm/current/lib/node_modules/pm2/bin/pm2}"
[ -f "$PM2" ] || PM2="$(command -v pm2 2>/dev/null)"
PM2_HOME_DIR="${PM2SYNC_PM2_HOME:-$HOME/.pm2}"
ECO="$PM2_HOME_DIR/ecosystem.config.cjs"
LOG="$PM2_HOME_DIR/boot.log"

mkdir -p "$PM2_HOME_DIR"

# 日志超过 512KB 只留最后 400 行
if [ -f "$LOG" ] && [ "$(wc -c <"$LOG" 2>/dev/null || echo 0)" -gt 524288 ]; then
	tail -n 400 "$LOG" >"$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi

log() { echo "$(date '+%F %T') $*" >>"$LOG"; }
pm2x() { "$NODE" "$PM2" "$@"; }

pid_of() { pm2x pid "$1" 2>/dev/null | tr -d '[:space:]'; }
is_up() { local p; p="$(pid_of "$1")"; [ -n "$p" ] && [ "$p" != "0" ]; }

log "===== 开机启动开始 ====="

# ---------- 0. 前置校验：工具链、文件、可解析 ----------
if [ ! -x "$NODE" ]; then
	log "致命：node 不存在 $NODE（nvm current 可能坏了），不做任何启动"
	exit 1
fi
if [ ! -f "$PM2" ]; then
	log "致命：pm2 入口不存在 $PM2，不做任何启动"
	exit 1
fi
if [ ! -f "$ECO" ]; then
	log "致命：缺少 $ECO，不做任何启动"
	exit 1
fi

if ! NAMES=$("$NODE" -e "
  const c = require('$ECO');
  const apps = (c && c.apps) || [];
  if (!apps.length) process.exit(2);
  console.log(apps.map(a => a.name).join(' '));
" 2>>"$LOG"); then
	log "致命：$ECO 解析失败或 apps 为空，不做任何启动"
	exit 1
fi
if [ -z "${NAMES:-}" ]; then
	log "致命：配置里没有应用名，不做任何启动"
	exit 1
fi
log "配置声明 $(echo "$NAMES" | wc -w | tr -d ' ') 个：$NAMES"

# 只取"开机应该起"的那些：autostart:false 的是人手动停掉的，开机保持停
# 单独拆开，是为了让复核环节知道"它停着是对的"，而不是当成启动失败反复拉起。
if ! AUTO_NAMES=$("$NODE" -e "
  const c = require('$ECO');
  const apps = (c && c.apps) || [];
  console.log(apps.filter(a => a.autostart !== false).map(a => a.name).join(' '));
" 2>>"$LOG"); then
	log "致命：$ECO 解析失败，不做任何启动"
	exit 1
fi
HELD_NAMES=$("$NODE" -e "
  const c = require('$ECO');
  const apps = (c && c.apps) || [];
  console.log(apps.filter(a => a.autostart === false).map(a => a.name).join(' '));
" 2>/dev/null)
log "开机自启 $(echo "$AUTO_NAMES" | wc -w | tr -d ' ') 个：$AUTO_NAMES"
[ -n "${HELD_NAMES:-}" ] && log "保持停止（autostart:false）$(echo "$HELD_NAMES" | wc -w | tr -d ' ') 个：$HELD_NAMES"

# ---------- 1. 全量启动（只认文件） ----------
pm2x start "$ECO" >>"$LOG" 2>&1
log "pm2 start ecosystem exit=$?"

# ---------- 2. 等守护进程就绪（最多 20s） ----------
ready=0
for _ in $(seq 1 20); do
	if pm2x ping >/dev/null 2>&1; then
		ready=1
		break
	fi
	sleep 1
done
if [ "$ready" != "1" ]; then
	log "致命：pm2 守护进程 20 秒内未就绪，放弃复核"
	exit 1
fi

# ---------- 3. 复核：应自启而未在线的，再拉一次 ----------
# 只查 AUTO_NAMES —— autostart:false 的应用停着是预期，不算失败
sleep 2
retry=0
for name in $AUTO_NAMES; do
	is_up "$name" && continue
	log "  未在线：$name，再启动一次"
	pm2x start "$ECO" --only "$name" >>"$LOG" 2>&1
	retry=$((retry + 1))
	sleep 1
done

sleep 3
failed=0
for name in $AUTO_NAMES; do
	is_up "$name" && continue
	log "  失败：$name 仍不在线，查 pm2 logs \"$name\" --err"
	failed=$((failed + 1))
done

# ---------- 4. 回写快照（仅运行时缓存，不参与开机决策） ----------
pm2x save >>"$LOG" 2>&1
log "完成：重试 $retry 个，失败 $failed 个"
log "===== 开机启动结束 ====="

exit 0
