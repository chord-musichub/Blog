#!/usr/bin/env bash
# One-time migration for the existing blog vhost. Run from a local terminal.
set -euo pipefail
cd "$(dirname "$0")/.."
remote=$(git remote get-url --push server)
if [[ ! "$remote" =~ ^(root@[a-zA-Z0-9._-]+):/root/songline-blog\.git$ ]]; then
  echo '无法确认博客服务器，请检查 Git 的 server 远端。' >&2
  exit 1
fi
host="${BASH_REMATCH[1]}"
base=https://blog.songline-blog.com
article=$(curl -fsS --max-time 15 "$base/sitemap.xml" | python3 -c '
import sys, xml.etree.ElementTree as ET
from urllib.parse import urlsplit
for node in ET.parse(sys.stdin).findall(".//{*}loc"):
    url = urlsplit(node.text or "")
    if url.scheme == "https" and url.netloc == "blog.songline-blog.com" and url.path.startswith("/posts/") and url.path != "/posts/":
        print(url.path)
        break
else:
    sys.exit("站点地图没有可用于验收的公开文章。")
')
[[ "$article" =~ ^/posts/[a-zA-Z0-9%._/-]+/$ ]] || { echo '文章网址格式异常，已停止。' >&2; exit 1; }
missing="/posts/nginx-missing-check-$(date +%s)-$$/"
echo "正在检查 $host 的博客配置。SSH 如需密码，请只在本机终端输入。"
ssh -o StrictHostKeyChecking=yes -o ConnectTimeout=12 "$host" "python3 - '$article' '$missing'" <<'PY'
import os, re, shutil, subprocess, sys, tempfile, time
from pathlib import Path

def run(*cmd):
    subprocess.run(cmd, check=True, timeout=30)

def check(site):
    return subprocess.check_output([
        "curl", "--noproxy", "*", "--resolve", "blog.songline-blog.com:443:127.0.0.1",
        "--max-time", "8", "-sS", "-o", "/dev/null", "-w", "%{http_code}",
        "https://blog.songline-blog.com" + site
    ], text=True)

paths = ["/", sys.argv[1], sys.argv[2]]
def codes():
    return [check(p) for p in paths]

def find_rule(dump):
    matches = []
    for filename in re.findall(r"(?m)^# configuration file (/.+):$", dump):
        file = Path(filename).resolve()
        if Path("/etc/nginx") not in file.parents or not file.is_file():
            continue
        text = file.read_bytes().decode("utf-8")
        for server in re.finditer(r"(?ms)^[ \t]*server\s*\{.*?(?=^[ \t]*server\s*\{|\Z)", text):
            block = server.group()
            if not re.search(r"(?m)^\s*server_name\s+blog\.songline-blog\.com\s*;", block):
                continue
            if not re.search(r"(?m)^\s*listen\s+[^;\n]*\b443\b", block):
                continue
            for location in re.finditer(r"(?m)^[ \t]*location\s+/\s*\{([^{}]*)\}", block):
                body = location[1]
                if re.search(r"(?m)^\s*error_page\s+404\b", body):
                    continue
                rule = re.search(r"(?m)^([ \t]*)try_files\s+\$uri\s+\$uri/\s+/index\.html\s*;", body)
                if rule:
                    start = server.start() + location.start(1) + rule.start()
                    replacement = rule[1] + "try_files $uri $uri/ =404;\n" + rule[1] + "error_page 404 /index.html;"
                    matches.append((file, text, text[:start] + replacement + text[start + len(rule[0]):]))
    if len(matches) != 1:
        sys.exit("没有唯一匹配的博客 HTTPS 回退规则，未修改配置。")
    return matches[0]

def replace(file, expected, content):
    info = file.stat()
    with tempfile.TemporaryDirectory(dir=file.parent, prefix=".songline-") as tmp:
        target = Path(tmp) / "config"
        target.write_bytes(content.encode("utf-8"))
        os.chown(target, info.st_uid, info.st_gid)
        shutil.copymode(file, target)
        if file.read_bytes() != expected.encode("utf-8"):
            sys.exit("配置已被其他进程修改，停止覆盖。")
        os.replace(target, file)

run("systemctl", "is-active", "--quiet", "nginx")
before = codes()
print("源站修改前（首页、正常文章、缺失文章）", before, flush=True)
wanted = ["200", "200", "404"]
if before == wanted:
    sys.exit(0)
if before != ["200", "200", "200"]:
    sys.exit("源站初始状态不符合预期，未修改配置。")
dump = subprocess.check_output(["nginx", "-T"], text=True, timeout=30)
file, original, updated = find_rule(dump)
backup = Path(tempfile.mkdtemp(prefix="songline-nginx-", dir="/var/backups")) / file.name
shutil.copy2(file, backup)
print("配置文件", file, "\n备份文件", backup, flush=True)
replace(file, original, updated)
try:
    run("nginx", "-t")
    run("systemctl", "reload", "nginx")
    for _ in range(8):
        time.sleep(0.5)
        after = codes()
        if after == wanted:
            print("源站修改后（首页、正常文章、缺失文章）", after)
            break
    else:
        raise RuntimeError("源站验收失败 " + str(after))
except BaseException:
    print("验收未通过，恢复原配置。", file=sys.stderr)
    replace(file, updated, original)
    run("nginx", "-t")
    run("systemctl", "reload", "nginx")
    raise
PY
for path in / "$article" "$missing"; do
  expected=200
  if [[ "$path" == "$missing" ]]; then expected=404; fi
  actual=$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "$base$path")
  echo "公网 HTTP $actual $path"
  [[ "$actual" == "$expected" ]] || { echo '源站已通过，但公网状态不一致，请检查代理和缓存。' >&2; exit 1; }
done
echo '源站与公网验收通过。'

