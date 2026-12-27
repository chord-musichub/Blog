#!/usr/bin/env bash
# 一键发布已经提交的 main。GitHub 同步独立进行，退出状态以服务器发布为准。
set -euo pipefail

case "${1:-}" in
  '') mode=--promote ;;
  --candidate) mode=--candidate ;;
  -h|--help)
    echo '用法：bash deploy/publish.sh [--candidate]'
    echo '默认同步 GitHub 并发布正式版。--candidate 只构建候选版，仍会同步 GitHub。'
    echo 'BLOG_GITHUB_TIMEOUT_SECONDS 可调整 GitHub 等待秒数，默认 45。'
    exit 0 ;;
  *) echo '未知参数，请使用 --help 查看用法。' >&2; exit 2 ;;
esac
[[ $# -le 1 ]] || { echo '只能指定一个发布选项。' >&2; exit 2; }

cd "$(dirname "$0")/.."
revision="$(git rev-parse --verify refs/heads/main^{commit})"
seconds="${BLOG_GITHUB_TIMEOUT_SECONDS:-45}"
[[ "$seconds" =~ ^[1-9][0-9]*$ ]] || seconds=45
log="$(mktemp /tmp/songline-github.XXXXXXXX)"
github_pid=''
cleanup() {
  if [[ -n "$github_pid" ]]; then
    kill "$github_pid" 2>/dev/null || true
    wait "$github_pid" 2>/dev/null || true
  fi
  rm -f -- "$log"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# 让服务器 SSH 独占终端，避免 GitHub 认证或网络卡顿阻塞部署。
echo "正在并行同步 main $revision，GitHub 最多等待 ${seconds} 秒。"
(
  git remote get-url --push origin >/dev/null
  export GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=/bin/false GCM_INTERACTIVE=never
  export GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -o BatchMode=yes}"
  exec timeout --kill-after=3s "${seconds}s" git push --no-follow-tags origin "$revision:refs/heads/main"
) </dev/null >"$log" 2>&1 &
github_pid=$!

server_status=0
BLOG_PUBLISH_REVISION="$revision" bash deploy/push-server.sh "$mode" || server_status=$?
github_status=0
wait "$github_pid" || github_status=$?
github_pid=''

echo
echo "本次发布 main $revision"
if [[ "$github_status" == 0 ]]; then
  echo 'GitHub 已同步。'
else
  if [[ "$github_status" == 124 || "$github_status" == 137 ]]; then
    echo 'GitHub 推送超时，尚未确认同步。' >&2
  else
    echo "GitHub 同步失败（退出状态 $github_status）。" >&2
  fi
  cat "$log" >&2
  echo "可单独补推本次提交：git push origin $revision:refs/heads/main" >&2
fi

if [[ "$server_status" != 0 ]]; then
  echo "服务器发布未成功完成（退出状态 $server_status），请检查上方日志和线上版本。" >&2
elif [[ "$mode" == --candidate ]]; then
  echo '服务器候选版已通过健康检查，正式版未切换。'
else
  echo '服务器正式版已上线并通过健康检查。'
fi
exit "$server_status"
