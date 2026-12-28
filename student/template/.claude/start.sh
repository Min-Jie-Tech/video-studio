#!/bin/bash
# 開工和存檔的入口。這個檔案複製出來之後不會再更新，所以只負責拿到工具包（.toolkit/），其他都交給工具包裡的 student/student.mjs。
#   bash .claude/start.sh         開工（開新對話時會自動跑；可以重跑）
#   bash .claude/start.sh save    存檔（Claude 講完、要問問題之前會自動跑）
#   bash .claude/start.sh mcp     剪片工具（.mcp.json 用）
set -u
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
cd "$(dirname "$0")/.." || exit 1
RAW="${VIDEO_STUDIO_RAW:-https://raw.githubusercontent.com/Min-Jie-Tech/video-studio}"
LOCK=.toolkit.lock

what=open; case "${1:-}" in open|save|mcp) what=$1; shift;; esac
input=""; case " $* " in *" --hook "*) input=$(cat);; esac

if [ "$what" = save ]; then
  [ -f .toolkit/.ready ] || exit 0
  printf '%s' "$input" | node .toolkit/student/student.mjs save "$@"; exit $?
fi

# 自動開工和剪片工具會同時跑進來，只有一個可以動手，另一個等它
lock() {
  local i
  for i in $(seq 900); do
    if mkdir "$LOCK" 2>/dev/null; then trap 'rmdir "$LOCK" 2>/dev/null' EXIT; return 0; fi
    [ -n "$(find "$LOCK" -maxdepth 0 -mmin +10 2>/dev/null)" ] && rmdir "$LOCK" 2>/dev/null
    sleep 1
  done
  return 1
}
get_toolkit() {
  local tmp sha; tmp=$(mktemp -d) || return 1
  curl -fsSL --retry 3 -m 60 "$RAW/main/student/RELEASE" -o "$tmp/RELEASE" || return 1
  sha=$(head -n 1 "$tmp/RELEASE")
  [ -f .toolkit/.ready ] && [ "$(cat .toolkit/.ready)" = "$sha" ] && return 0
  curl -fsSL --retry 3 -m 60 "$RAW/$sha/student/get.mjs" -o "$tmp/get.mjs" && node "$tmp/get.mjs" .toolkit "$tmp/RELEASE" "$RAW"
}
prepare() {
  # 同一個對話不換版。放著很久的電腦（不是雲端）開新對話時才看有沒有新版
  if [ -f .toolkit/.ready ]; then
    case "$input" in *'"startup"'*) [ -n "$(find .toolkit/.ready -mmin +10)" ] || return 0;; *) return 0;; esac
  fi
  get_toolkit || { [ -f .toolkit/.ready ] && return 0; return 1; }
  node .toolkit/student/student.mjs prepare
}

lock; problem=$(prepare 2>&1) || failed=1; rmdir "$LOCK" 2>/dev/null; trap - EXIT
if [ "$what" = mcp ]; then
  [ -n "$problem" ] && echo "$problem" >&2
  exec bash .toolkit/studio/bin/studio-mcp
fi
[ -n "${failed:-}" ] && printf '【開工沒完成】剪片工具還沒準備好。先重跑一次 bash .claude/start.sh；還是不行，把下面的訊息用白話告訴使用者，請他傳給老師。\n%s\n' "$problem" | tail -n 25
[ -f .toolkit/student/student.mjs ] && node .toolkit/student/student.mjs status
exit 0
