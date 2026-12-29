# Shared by candidate builds and promotions, including direct invocations.
# Lock an existing directory so that recovery also works on a full filesystem.
if [[ ! /proc/self/fd/9 -ef "$APP_ROOT" ]]; then
  exec 9<"$APP_ROOT"
fi
flock -n 9 || { echo "已有发布或清理正在进行。" >&2; exit 1; }
[[ "$HEALTH_WAIT_SECONDS" =~ ^[1-9][0-9]*$ ]] || { echo "BLOG_HEALTH_WAIT_SECONDS 必须是正整数。" >&2; exit 2; }

check_build_space() {
  local minimum="${BLOG_MIN_FREE_MIB:-2048}" available
  [[ "$minimum" =~ ^[1-9][0-9]{0,7}$ ]] || { echo 'BLOG_MIN_FREE_MIB 必须是正整数。' >&2; return 2; }
  available="$(df -Pm -- "$RELEASES_DIR" | awk 'NR==2 {print $4}')"
  if [[ ! "$available" =~ ^[0-9]+$ ]] || (( available < minimum )); then
    echo "磁盘空间不足：$RELEASES_DIR 可用 ${available} MiB，至少需 ${minimum} MiB。请先预览清理历史版本。" >&2
    return 1
  fi
}

wait_for_release() {
  local port="$1" directory="$2" service="$3" attempt code invocation
  for ((attempt = 1; attempt <= HEALTH_WAIT_SECONDS; attempt++)); do
    code="$(curl --silent --max-time 3 --output /dev/null --write-out '%{http_code}' \
      "http://127.0.0.1:$port/healthz?startup=1")" || code=000
    if [[ "$code" == 503 ]]; then
      echo "$service 首次站点构建失败，停止等待。" >&2
      break
    fi
    if [[ "$code" == 200 && -s "$directory/build/public/index.html" ]]; then
      return 0
    fi
    sleep 1
  done
  echo "$service 未通过启动检查。请查看 journalctl -u $service -n 50 --no-pager" >&2
  invocation="$(systemctl show -p InvocationID --value "$service")" || invocation=''
  if [[ "$invocation" =~ ^[0-9a-f]{32}$ ]]; then
    journalctl --no-pager -o cat -n 40 "_SYSTEMD_INVOCATION_ID=$invocation" \
      | grep -A 4 'initial site build error:' >&2 || true
  fi
  df -h -- "$directory" >&2 || true
  return 1
}
