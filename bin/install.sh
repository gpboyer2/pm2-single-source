#!/bin/bash
# 安装 pm2-single-source 到本机。
#
#   ./bin/install.sh              安装到 ~/.local/{bin,lib}
#   ./bin/install.sh --dry-run    只看会做什么，不动文件
#   PM2SYNC_HOME=/opt/pm2 ./bin/install.sh   装到别处
#
# 装完：
#   1. ~/.zshrc 里的 pm2() 包装函数接管 save/start/stop/delete → 自动提交配置
#   2. 开机自启脚本 bin/pm2-boot.sh 可挂到 LaunchAgent（macOS）
set -u

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOME_DIR="${PM2SYNC_HOME:-$HOME/.local}"
BIN_DIR="$HOME_DIR/bin"
LIB_DIR="$HOME_DIR/lib/pm2sync"
DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

NODE_BIN="${PM2SYNC_NODE_BIN:-$HOME/.nvm/current/bin/node}"
[ -x "$NODE_BIN" ] || NODE_BIN="$(command -v node 2>/dev/null)"

say() { printf '%s\n' "$*"; }
run() {
  if [ "$DRY_RUN" = "1" ]; then
    say "  [dry-run] $*"
  else
    "$@"
  fi
}

say "安装到 $HOME_DIR"
say ""

# ── 1. 拷脚本 ───────────────────────────────────────────────
say "1/4 复制可执行脚本到 $BIN_DIR"
mkdir -p "$BIN_DIR"
for f in pm2-sync.js pm2-inspect.js; do
  run cp "$REPO_ROOT/bin/$f" "$BIN_DIR/$f"
  run chmod 755 "$BIN_DIR/$f"
  say "  $f"
done
for f in pm2-boot.sh pm2-rollback.sh; do
  run cp "$REPO_ROOT/bin/$f" "$BIN_DIR/$f"
  run chmod 755 "$BIN_DIR/$f"
  say "  $f"
done

# 用户命令名（跟 README 里写的一致）
for pair in "pm2-sync.js:pm2sync" "pm2-inspect.js:pm2巡检" "pm2-rollback.sh:pm2回滚"; do
  src="${pair%%:*}"; dst="${pair##*:}"
  if [ "$DRY_RUN" = "1" ]; then
    say "  [dry-run] ln -s $src $dst"
  else
    ln -sf "$BIN_DIR/$src" "$BIN_DIR/$dst"
    say "  $dst → $src"
  fi
done

# ── 2. 拷库 ─────────────────────────────────────────────────
say "2/4 复制库到 $LIB_DIR"
mkdir -p "$LIB_DIR"
for f in "$REPO_ROOT"/lib/pm2sync/*.js; do
  run cp "$f" "$LIB_DIR/"
  say "  $(basename "$f")"
done

# ── 3. 装 zsh 包装函数 ──────────────────────────────────────
say "3/4 配置 zsh 包装函数"
ZSHRC="$HOME_DIR/../.zshrc"
[ -f "$HOME/.zshrc" ] && ZSHRC="$HOME/.zshrc"

MARK_BEGIN="# ══ pm2 提交同步 ══"
MARK_END="# ══ pm2 提交同步 end ══"

if [ -f "$ZSHRC" ] && grep -qF "$MARK_BEGIN" "$ZSHRC"; then
  say "  已有包装函数，替换旧版本"
  if [ "$DRY_RUN" = "1" ]; then
    say "  [dry-run] 替换 $ZSHRC 里的旧块"
  elif [ -x "$NODE_BIN" ]; then
    "$NODE_BIN" -e '
      const fs=require("fs");
      const file=process.argv[1], begin=process.argv[2], end=process.argv[3];
      let s=fs.readFileSync(file,"utf8");
      const bi=s.indexOf(begin), ei=s.indexOf(end);
      if(bi>=0&&ei>bi){ s=s.slice(0,bi)+s.slice(ei+end.length); }
      fs.writeFileSync(file,s,"utf8");
    ' "$ZSHRC" "$MARK_BEGIN" "$MARK_END" || say "  ! 清理旧块失败，继续追加"
  else
    say "  ! 找不到 node，跳过清理（请手动删旧块）"
  fi
else
  say "  追加到 $ZSHRC"
fi

BLOCK_FILE="$(mktemp)"
cat >"$BLOCK_FILE" <<'ZSHBLOCK'

# ══ pm2 提交同步 ══
# save / delete / stop / start 之后自动对齐唯一真源 ~/.pm2/ecosystem.config.cjs。
# 手动 stop = "开机别起它"（写 autostart:false），手动 start = 恢复自启。
# 崩溃自愈走 pm2 内部路径，不经过这里。
_pm2_sync() { "${PM2SYNC_NODE_BIN:-node}" "${PM2SYNC_BIN_DIR:-$HOME/.local/bin}/pm2-sync.js" "$@" 2>&1 | sed 's/^/  /' }
pm2() {
  command pm2 "$@"
  local rc=$?
  local sub="${1:-}"
  (( rc != 0 )) && return $rc
  case "$sub" in
    save|delete|del|stop|start|restart) _pm2_sync ;;
  esac
  return $rc
}
# ══ pm2 提交同步 end ══
ZSHBLOCK

if [ "$DRY_RUN" = "1" ]; then
  say "  [dry-run] 追加包装函数到 $ZSHRC"
else
  cat "$BLOCK_FILE" >>"$ZSHRC"
  say "  已追加"
fi
rm -f "$BLOCK_FILE"

# ── 4. 提示 LaunchAgent ─────────────────────────────────────
say "4/4 开机自启"
say "  macOS：新建 ~/Library/LaunchAgents/pm2.peng.plist，内容见 docs/agents/LAUNCHAGENT.md"
say "  手动验证（不用重启）：$BIN_DIR/pm2-boot.sh"

say ""
say "完成。新开一个终端窗口让 zshrc 生效，然后："
say "  pm2巡检    看一致性"
say "  pm2 save   提交一次"
