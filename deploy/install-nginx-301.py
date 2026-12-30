#!/usr/bin/env python3
"""为正式站的旧文章安装 Nginx 301 规则。默认只预览，--apply 才写入。"""
import argparse
import fcntl
import os
import re
import subprocess
import sys
import tempfile
import textwrap
import time
from pathlib import Path
from urllib.parse import quote

ROOT = Path("/opt/songline-blog")
NGINX_DIR = Path("/etc/nginx")
BACKUPS = Path("/var/backups")
HOST = "blog.songline-blog.com"
HTTPS_PORT = 443
BACKEND = "http://127.0.0.1:8080"
RULE = """# Only generated redirect stubs need the app. Normal posts stay static.
location ^~ /posts/ {
    error_page 418 = @songline_post_redirect;
    if (-f $request_filename/songline-redirect.txt) { return 418; }
    try_files $uri $uri/ =404;
    error_page 404 /index.html;
}
location @songline_post_redirect {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
}"""


def check(ok, message):
    if not ok:
        raise ValueError(message)


def run(*args):
    return subprocess.check_output(args, text=True, timeout=30)


# Keep source offsets. Quoted strings, escaped delimiters, comments and
# ${variables} must not open or close a server/location block.
TOKEN = re.compile(r"""
    \s+ | \#[^\n]* | [{};] |
    (?: \\. | \$\{\w+\} | \$(?!\{) | [^\s\#{};'"\\$]
      | "(?:[^"\\]|\\.)*" | '(?:[^'\\]|\\.)*' )+
    | (?P<unknown>.)
""", re.VERBOSE)


def directives(source):
    tokens = (m for m in TOKEN.finditer(source) if not m[0].isspace() and not m[0].startswith("#"))

    def block(nested):
        words, nodes = [], []
        for token in tokens:
            check(not token.lastgroup, "无法解析 Nginx 配置，未修改")
            word = token[0]
            if word == "}":
                check(nested and not words, "无法识别 Nginx 配置边界")
                return nodes
            if word in (";", "{"):
                check(words, "无法识别 Nginx 指令")
                children = block(True) if word == "{" else []
                nodes.append((words, children, start))
                words = []
            else:
                if not words:
                    start = token.start()
                words.append(word.strip("\"'"))
        check(not nested and not words, "Nginx 配置不完整")
        return nodes

    return block(False)


def servers(nodes):
    for words, children, _ in nodes:
        if words == ["server"]:
            yield children
        elif words == ["http"]:
            yield from servers(children)


def signature(nodes):
    return [(words, signature(children)) for words, children, _ in nodes]


def plan(dump):
    matches = []
    paths = {Path(name).resolve() for name in re.findall(r"(?m)^# configuration file (/.+):$", dump)}
    for path in sorted(paths):
        if NGINX_DIR not in path.parents or not path.is_file():
            continue
        raw = path.read_bytes()
        if HOST.encode() not in raw.lower():
            continue
        source = raw.decode()
        for server in servers(directives(source)):
            names = [n.lower() for w, _, _ in server if w[0] == "server_name" for n in w[1:]]
            if HOST in names and any(w[0] == "listen" and w[1].split(":")[-1] == str(HTTPS_PORT)
                                     and "ssl" in w for w, _, _ in server):
                check(set(names) == {HOST}, "博客与其他域名共用 HTTPS 配置，未修改")
                matches.append((path, source, server))
    check(len(matches) == 1, f"找到 {len(matches)} 个博客 HTTPS 配置，需要唯一匹配，未修改")
    path, source, server = matches[0]
    roots = [Path(w[1]) for w, _, _ in server if w[0] == "root"]
    public = ROOT / "current/build/public"
    check(len(roots) == 1 and roots[0] in (public, ROOT / "current/published")
          and public.is_dir() and roots[0].samefile(public), "站点根目录未指向正式版，未修改")
    locations = [node for node in server if node[0][0] == "location"]
    existing = [node for node in locations if "posts" in node[0][-1].lower()
                or node[0][-1] == "@songline_post_redirect"]
    if existing:
        check(signature(existing) == signature(directives(RULE)), "已有自定义或不完整的文章规则，未覆盖")
        return path, source, source
    fallback = [(children, start) for w, children, start in locations if w == ["location", "/"]]
    check(len(fallback) == 1, "未找到唯一的 location /，未修改")
    children, start = fallback[0]
    check(any(w in (["try_files", "$uri", "$uri/", "=404"],
                    ["try_files", "$uri", "$uri/", "/index.html"]) for w, _, _ in children)
          and all(w[0] in ("try_files", "error_page") for w, _, _ in children),
          "首页回退规则与项目模板不符，未修改")
    line = source.rfind("\n", 0, start) + 1
    indent = source[line:start]
    check(not indent.strip(), "location / 未独占一行，未修改")
    newline = "\r\n" if "\r\n" in source else "\n"
    addition = (textwrap.indent(RULE, indent) + "\n\n").replace("\n", newline)
    return path, source, source[:line] + addition + source[line:]


def sample():
    check(not (ROOT / "shared/data/content/legacy-urls").exists(), "当前为旧网址回退模式，请勿安装 301")
    public = ROOT / "current/build/public"
    for marker in sorted((public / "posts").glob("*/songline-redirect.txt")):
        check(not marker.is_symlink() and not marker.parent.is_symlink()
              and marker.is_file() and marker.stat().st_size < 128, "文章跳转标记异常")
        target = marker.read_text().strip()
        check(re.fullmatch(r"/posts/a[0-9a-f]{12}/", target)
              and (public / target[1:] / "index.html").is_file(), "正式版的短网址目标异常")
        return "/posts/" + quote(marker.parent.name) + "/", target
    raise ValueError("正式版没有可验证的旧文章跳转标记，请先提升支持短网址的版本。没有旧链接时无需安装")


def request(path, backend=False):
    origin = BACKEND if backend else f"https://{HOST}"
    result = run("curl", "-q", "--noproxy", "*", "--resolve", f"{HOST}:{HTTPS_PORT}:127.0.0.1",
                 "--max-time", "6", "-sS", "-o", "/dev/null", "-w", "%{http_code} %{redirect_url}",
                 origin + path)
    code, _, location = result.partition(" ")
    return origin, code, location


def probe(path, status, target=None, backend=False):
    origin, code, location = request(path, backend)
    check(code == str(status) and (not target or location == origin + target),
          f"{origin}{path} 预期 {status} {target or ''}，实际 {code} {location}")


def verify(old, target):
    for attempt in range(8):
        try:
            probe(old, 301, target)
            probe(target, 200)
            probe("/", 200)
            probe("/posts/", 200)
            return
        except (ValueError, subprocess.CalledProcessError):
            if attempt == 7:
                raise
            time.sleep(0.4)


def replace(path, expected, content):
    info = path.stat()
    with tempfile.TemporaryDirectory(dir=path.parent, prefix=".songline-") as tmp:
        new = Path(tmp) / "config"
        new.write_bytes(content.encode())
        os.chown(new, info.st_uid, info.st_gid)
        new.chmod(info.st_mode & 0o7777)
        check(not path.is_symlink() and path.read_bytes() == expected.encode(),
              "配置已被其他进程修改，停止覆盖，请核对备份")
        os.replace(new, path)


def install(apply):
    path, original, updated = plan(run("nginx", "-T"))
    print("博客 HTTPS 配置", path)
    if original == updated:
        print("已有完整规则，无需写入。")
    elif not apply:
        print("预览，将在 location / 前加入以下内容，未写入或重载。\n" + RULE)
        return
    run("systemctl", "is-active", "--quiet", "nginx")
    old, target = sample()
    print("验收样本", old, "→", target, flush=True)
    query = "?songline_check=301"
    probe("/healthz?startup=1", 200, backend=True)
    probe(old + query, 301, target + query, backend=True)
    # A rule inside an included snippet may already handle this path.
    _, before, _ = request(old + query)
    if original == updated or before == "301":
        verify(old + query, target + query)
        print("现有 301 规则验收通过。")
        return
    check(before == "200", f"旧文章原始响应异常（HTTP {before}），未修改")
    probe("/", 200)
    probe(target, 200)
    backup = Path(tempfile.mkdtemp(prefix="songline-nginx-301-", dir=BACKUPS)) / path.name
    with backup.open("xb") as out:
        out.write(original.encode())
        out.flush()
        os.fsync(out.fileno())
    print("原配置备份", backup, flush=True)
    replace(path, original, updated)
    reload_started = False
    try:
        run("nginx", "-t")
        reload_started = True
        run("systemctl", "reload", "nginx")
        verify(old + query, target + query)
    except BaseException:
        print("检查失败，正在恢复原配置。", file=sys.stderr)
        replace(path, updated, original)
        run("nginx", "-t")
        if reload_started:
            run("systemctl", "reload", "nginx")
        print("已恢复原配置。", file=sys.stderr)
        raise
    print("安装成功，源站旧链接 301、查询参数、目标文章、首页及文章索引均已验证。")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="备份、安装并验收，失败自动恢复")
    args = parser.parse_args()
    check(os.geteuid() == 0, "请在博客服务器上用 sudo 运行")
    fd = os.open(ROOT, os.O_RDONLY | os.O_DIRECTORY)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise ValueError("已有发布、清理或配置操作在进行，请稍后重试") from None
        install(args.apply)
    finally:
        os.close(fd)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        sys.exit(f"301 配置操作已停止：{exc}")
