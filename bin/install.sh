#!/bin/bash
# 安装 pm2-single-source。
#
#   ./bin/install.sh              安装并更新 ~/.local 下的入口
#   ./bin/install.sh --dry-run    只看会做什么，不动文件
#   ./bin/install.sh --uninstall  拆掉入口与安装根（不动 ~/.pm2 里的配置）
#
# 安装布局（单一运行时根）：
#   ~/.local/share/pm2-single-source/   唯一一份文件
#     bin/    可执行文件
#     lib/    库
#     share/  VERSION
#   ~/.local/bin/                        只放软链接（PATH 里的入口）
#
# 命令名固定，都用中文/英文习惯叫法：
#   PM2进程守护   开机自启
#   pm2巡检       看一致性
#   pm2回滚       回滚配置
#   pm2sync       提交同步（一般由 pm2 包装函数自动调）
#
# 幂等：重复跑不会产生第二份文件，链接会指向新版本。
set -u

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PREFIX="${PM2SYNC_PREFIX:-$HOME/.local}"
INSTALL_ROOT="$PREFIX/share/pm2-single-source"
BIN_DIR="$PREFIX/bin"
LIB_DIR="$INSTALL_ROOT/lib/pm2sync"
DOCS_DIR="$INSTALL_ROOT/docs"
DRY_RUN=0
MODE="install"

case "${1:-}" in
  --dry-run) DRY_RUN=1 ;;
  --uninstall) MODE="uninstall" ;;
  "") ;;
  *) echo "未知参数：$1"; exit 1 ;;
esac

NODE_BIN="${PM2SYNC_NODE_BIN:-$HOME/.nvm/current/bin/node}"
[ -x "$NODE_BIN" ] || NODE_BIN="$(command -v node 2>/dev/null)"

# 命令名 → 源文件。名字固定，改这里等于改全局。
COMMANDS=(
  "PM2进程守护:pm2-boot.sh"
  "pm2巡检:pm2-inspect.js"
  "pm2回滚:pm2-rollback.sh"
  "pm2sync:pm2-sync.js"
  "pm2版本:pm2-version.js"
)

say() { printf '%s\n' "$*"; }
run() {
  if [ "$DRY_RUN" = "1" ]; then
    say "  [dry-run] $*"
  else
    "$@"
  fi
}

# ── 卸载 ────────────────────────────────────────────────────
if [ "$MODE" = "uninstall" ]; then
  say "卸载 pm2-single-source"
  for pair in "${COMMANDS[@]}"; do
    dst="${pair%%:*}"
    run rm -f "$BIN_DIR/$dst"
  done
  run rm -rf "$INSTALL_ROOT"
  say ""
  say "已拆掉入口与安装根。"
  say "注意：~/.pm2/ecosystem.config.cjs 与 ~/.pm2/history/ 保留未动。"
  say "     LaunchAgent 仍指向 ~/.local/bin/PM2进程守护 —— 请一并删除或改指向。"
  exit 0
fi

# ── 1. 装文件（覆盖到唯一根）────────────────────────────────
say "1/4 装到 $INSTALL_ROOT"
mkdir -p "$INSTALL_ROOT/bin" "$LIB_DIR" "$DOCS_DIR" "$BIN_DIR" "$INSTALL_ROOT/share"

for f in pm2-sync.js pm2-inspect.js pm2-boot.sh pm2-rollback.sh pm2-version.js; do
  run cp "$REPO_ROOT/bin/$f" "$INSTALL_ROOT/bin/$f"
  run chmod 755 "$INSTALL_ROOT/bin/$f"
done
run cp "$REPO_ROOT/bin/_lib.js" "$INSTALL_ROOT/bin/_lib.js"
run chmod 644 "$INSTALL_ROOT/bin/_lib.js"
say "  bin/    5 个可执行 + _lib.js 引导"

for f in "$REPO_ROOT"/lib/pm2sync/*.js; do
  run cp "$f" "$LIB_DIR/"
done
say "  lib/    $(ls "$REPO_ROOT"/lib/pm2sync/*.js | wc -l | tr -d ' ') 个库文件"

for f in README.md README.en.md CONTRIBUTING.md HANDOVER.md; do
  [ -f "$REPO_ROOT/$f" ] && run cp "$REPO_ROOT/$f" "$DOCS_DIR/$f"
done
[ -d "$REPO_ROOT/docs/agents" ] && run cp -R "$REPO_ROOT/docs/agents" "$DOCS_DIR/"
say "  docs/   文档随版本走"

# 版本标记：装了什么版本，跑起来的人能查
VERSION=$(cd "$REPO_ROOT" && git describe --tags --always --dirty 2>/dev/null || echo "unknown")
if [ "$DRY_RUN" = "1" ]; then
  say "  [dry-run] 写 VERSION = $VERSION"
else
  printf '%s\n' "$VERSION" >"$INSTALL_ROOT/share/VERSION"
  say "  share/  VERSION = $VERSION"
fi

# ── 2. 装入口（只放软链接）─────────────────────────────────
say "2/4 建入口软链接到 $BIN_DIR"
for pair in "${COMMANDS[@]}"; do
  dst="${pair%%:*}"; src="${pair##*:}"
  if [ "$DRY_RUN" = "1" ]; then
    say "  [dry-run] ln -sf $INSTALL_ROOT/bin/$src $BIN_DIR/$dst"
  else
    ln -sf "$INSTALL_ROOT/bin/$src" "$BIN_DIR/$dst"
    say "  $dst → $src"
  fi
done

# ── 3. zsh 包装函数 ─────────────────────────────────────────
say "3/4 配置 zsh 包装函数"
ZSHRC="$HOME/.zshrc"
MARK_BEGIN="# ══ pm2 提交同步 ══"
MARK_END="# ══ pm2 提交同步 end ══"

# 旧版可能写过另一套标记，先清掉
for old in "# ══ pm2 提交同步 ══" "# ── pm2 提交同步 ──"; do
  if [ -f "$ZSHRC" ] && grep -qF "$old" "$ZSHRC"; then
    say "  发现旧标记，清理"
    if [ "$DRY_RUN" = "1" ]; then
      say "  [dry-run] 清理 $ZSHRC 里的旧块"
    elif [ -x "$NODE_BIN" ]; then
      "$NODE_BIN" -e '
        const fs=require("fs");
        const file=process.argv[1], begin=process.argv[2];
        let s=fs.readFileSync(file,"utf8");
        let bi=s.indexOf(begin);
        if(bi>=0){
          const rest=s.slice(bi);
          const endMark="# ══ pm2 提交同步 end ══";
          const ei=rest.indexOf(endMark);
          if(ei>=0) s=s.slice(0,bi)+rest.slice(ei+endMark.length);
          else {
            const lines=s.split("\n");
            const idx=lines.findIndex(l=>l.includes(begin));
            let end=idx;
            for(let i=idx;i<lines.length;i++){ if(lines[i].trim()==="}"){end=i;break;} }
            s=lines.slice(0,idx).concat(lines.slice(end+1)).join("\n");
          }
          fs.writeFileSync(file,s,"utf8");
        }
      ' "$ZSHRC" "$MARK_BEGIN" || say "  ! 清理失败，请手动检查 $ZSHRC"
    fi
  fi
done

BLOCK_FILE="$(mktemp)"
cat >"$BLOCK_FILE" <<'ZSHBLOCK'

# ══ pm2 提交同步 ══
# save / delete / stop / start 之后自动对齐唯一真源 ~/.pm2/ecosystem.config.cjs。
# 手动 stop = "开机别起它"（写 autostart:false），手动 start = 恢复自启。
# start / restart 会把原命令传给同步器：被 autostart:false 拦住（pm2 假报成功）时
# 自动拉回，不用再手动改配置。
# 崩溃自愈走 pm2 内部路径，不经过这里。
_pm2_sync() { "${PM2SYNC_NODE_BIN:-node}" "${PM2SYNC_BIN_DIR:-$HOME/.local/bin}/pm2sync" "$@" 2>&1 | sed 's/^/  /' }
pm2() {
  command pm2 "$@"
  local rc=$?
  local sub="${1:-}"
  (( rc != 0 )) && return $rc
  case "$sub" in
    save|delete|del|stop|start|restart) _pm2_sync "$@" ;;
  esac
  return $rc
}
# ══ pm2 提交同步 end ══
ZSHBLOCK

if [ "$DRY_RUN" = "1" ]; then
  say "  [dry-run] 追加包装函数到 $ZSHRC"
else
  cat "$BLOCK_FILE" >>"$ZSHRC"
  say "  已追加到 $ZSHRC"
fi
rm -f "$BLOCK_FILE"

# ── 4. 开机自启检查 ─────────────────────────────────────────
say "4/4 检查开机自启"
PLIST="$HOME/Library/LaunchAgents/pm2.peng.plist"
if [ -f "$PLIST" ]; then
  if grep -q "PM2进程守护" "$PLIST"; then
    say "  ✓ LaunchAgent 已指向 PM2进程守护"
  else
    say "  ! LaunchAgent 存在但没指向 PM2进程守护，手动检查：$PLIST"
  fi
else
  say "  macOS：建 ~/Library/LaunchAgents/pm2.peng.plist，模板见 docs/agents/LAUNCHAGENT.md"
fi
say "  手动验证（不用重启）：PM2进程守护"

say ""
say "完成。新开一个终端窗口让 zshrc 生效，然后："
say "  PM2进程守护    开机自启"
say "  pm2巡检        看一致性"
say "  pm2回滚        回滚配置"
