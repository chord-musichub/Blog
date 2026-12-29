#!/usr/bin/env bash
# 本地运行。普通推送只更新远端 main，不重启任何服务。
set -euo pipefail

case "${1:-}" in
  '') mode=push ;;
  --candidate) mode=candidate ;;
  --promote) mode=promote ;;
  --prune-preview|--prune-apply) mode="$1" ;;
  -h|--help)
    echo '用法：bash deploy/push-server.sh [--candidate | --promote | --prune-preview | --prune-apply]'
    echo '--prune-preview 仅预览，--prune-apply 清理历史版本。两者都不推送或重启服务。'
    echo '默认只推送本地 main。--candidate 同时构建预览版，--promote 构建并切换正式版。'
    exit 0 ;;
  *) echo '未知参数，请使用 --help 查看用法。' >&2; exit 2 ;;
esac
[[ $# -le 1 ]] || { echo '只能指定一个发布选项。' >&2; exit 2; }

cd "$(dirname "$0")/.."
url="$(git remote get-url --push --all server)" || {
  echo '请先按 docs/SERVER_DEPLOYMENT.md 配置 server 远端。' >&2
  exit 1
}
if [[ ! "$url" =~ ^(root@[a-zA-Z0-9._-]+):/root/songline-blog\.git$ ]]; then
  echo 'server 必须仅有一个推送地址，格式为 root@主机:/root/songline-blog.git。' >&2
  exit 1
fi
host="${BASH_REMATCH[1]}"
if [[ "$mode" == --prune-* ]]; then
  # Stream the local script even if the server has no free space for an update.
  args=''
  if [[ "$mode" == --prune-apply ]]; then args=' --apply'; fi
  exec ssh "$host" "python3 -I -B -$args" < deploy/prune-releases.py
fi
# 双端发布在启动时已锁定 main，避免并行推送期间新提交导致两端版本不同。
revision="$(git rev-parse --verify --end-of-options "${BLOG_PUBLISH_REVISION:-refs/heads/main}^{commit}")"
echo "准备推送本地 main $revision 到 $host"
if [[ "$(git rev-parse HEAD)" != "$revision" || -n "$(git status --porcelain)" ]]; then
  echo '注意：只推送 main 已提交的版本，不包含工作区或其他分支的修改。' >&2
fi

# 复用本次登录，使用密码登录时也无需为初始化、推送、构建分别输入。
session="$(mktemp -d /tmp/songline-push.XXXXXXXX)"
cleanup() {
  ssh -S "$session/control" -O exit "$host" >/dev/null 2>&1 || true
  rmdir "$session" 2>/dev/null || true
}
trap cleanup EXIT
ssh -o ControlMaster=auto -o ControlPersist=60 -S "$session/control" "$host" 'bash -se' <<'REMOTE'
umask 077
repo=/root/songline-blog.git
if [[ ! -e "$repo" && ! -L "$repo" ]]; then
  git init --bare --initial-branch=main "$repo"
  git --git-dir="$repo" config receive.denyNonFastForwards true
  git --git-dir="$repo" config receive.denyDeletes true
fi
if [[ -L "$repo" || "$(git --git-dir="$repo" rev-parse --is-bare-repository)" != true ]]; then
  echo "目标不是独立的裸仓库，已停止：$repo" >&2
  exit 1
fi
REMOTE

GIT_SSH_COMMAND="ssh -S $session/control" git push --no-follow-tags server "$revision:refs/heads/main"
if [[ "$mode" == push ]]; then
  echo '推送完成，线上版本未切换。构建候选版可执行 bash deploy/push-server.sh --candidate'
  exit 0
fi

# 从刚推送的提交中读取更新入口，不依赖服务器已安装的入口版本。
args='--ref main'
if [[ "$mode" == promote ]]; then args+=' --promote'; fi
git show "$revision:deploy/server-update.sh" | ssh -S "$session/control" "$host" \
  "flock -n /root/songline-blog.git/deploy.lock env BLOG_REPOSITORY_URL=file:///root/songline-blog.git BLOG_EXPECTED_REVISION=$revision bash -s -- $args"
