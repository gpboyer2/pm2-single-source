#!/bin/bash
# 回滚 ecosystem.config.cjs 到某次历史备份
#   pm2-rollback        列出最近 10 份备份
#   pm2-rollback 2      恢复倒数第 2 份
set -u

HOME_DIR="${PM2SYNC_HOME:-$HOME}"
NODE="${PM2SYNC_NODE_BIN:-$HOME_DIR/.nvm/current/bin/node}"
[ -x "$NODE" ] || NODE="$(command -v node 2>/dev/null)"
PM2_HOME_DIR="${PM2SYNC_PM2_HOME:-$HOME_DIR/.pm2}"
HIST="$PM2_HOME_DIR/history"
ECO="$PM2_HOME_DIR/ecosystem.config.cjs"

files=()
while IFS= read -r f; do
  [ -n "$f" ] && files+=("$f")
done < <(ls -1t "$HIST"/ecosystem-*.cjs 2>/dev/null)

if [ ${#files[@]} -eq 0 ]; then
  echo "没有可用备份（$HIST 为空）"
  exit 1
fi

if [ -z "${1:-}" ]; then
  echo "可用备份（1 最新）："
  i=1
  for f in "${files[@]}"; do
    ts=$(basename "$f" .cjs | sed 's/^ecosystem-//')
    cnt=$("$NODE" -e "try{console.log((require('$f').apps||[]).length+' 个应用')}catch(e){console.log('无法解析')}" 2>/dev/null)
    printf "  %2d) %s  %-12s %s 行\n" "$i" "$ts" "$cnt" "$(wc -l <"$f" | tr -d ' ')"
    i=$((i + 1))
    [ $i -gt 10 ] && break
  done
  echo
  echo "用法：pm2-rollback <序号>"
  exit 0
fi

n="$1"
if ! echo "$n" | grep -qE '^[0-9]+$' || [ "$n" -lt 1 ] || [ "$n" -gt ${#files[@]} ]; then
  echo "序号无效：$n"
  exit 1
fi

src="${files[$((n - 1))]}"

# 回滚本身也可能是误操作，先把当前状态存一份
stamp=$(date +%Y%m%d%H%M%S)
cp "$ECO" "$HIST/pre-rollback-$stamp.cjs"
ls -1t "$HIST"/pre-rollback-*.cjs 2>/dev/null | tail -n +11 | xargs -I{} rm -f {} 2>/dev/null

cp "$src" "$ECO"
if "$NODE" -e "const c=require('$ECO'); if(!c.apps||!c.apps.length) process.exit(1)" 2>/dev/null; then
  echo "已恢复：$(basename "$src")"
  echo "配置已改，运行中还跑着旧的。让配置生效："
  echo "  pm2 start $ECO"
else
  cp "$HIST/pre-rollback-$stamp.cjs" "$ECO"
  echo "✗ 该备份无法解析，已退回回滚前状态"
  exit 1
fi
