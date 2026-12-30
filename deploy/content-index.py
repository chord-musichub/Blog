#!/usr/bin/env python3
"""Read-only by default. The index never moves posts or uploaded media."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
from urllib.parse import unquote


def check(condition, message):
    if not condition:
        raise ValueError(message)


def read_records(data, relative):
    name = Path(relative).name
    files = [p for p in (data / relative, data / name) if p.exists()]
    check(len(files) < 2, f"新旧数据同时存在，需先核对 {name}")
    if not files:
        return {}, None
    path = files[0]
    check(not path.is_symlink() and path.is_file(), f"非常规文件 {path}")
    values = json.loads(path.read_bytes())
    check(isinstance(values, dict), f"{name} 格式不正确")
    return values, path


def routes(records, legacy):
    claimed = set()
    for key, row in records.items():
        if row.get("status") == "deleted":
            continue
        slug = row.get("slug", "")
        check(row.get("id") == key, "文章 ID 与存储键不一致")
        if not slug and row.get("status") != "published":
            continue
        check(slug and not slug.startswith(".") and "/" not in slug and "\\" not in slug, f"异常路径 {slug!r}")
        check(slug.lower() not in claimed, f"重复路径 {slug}")
        claimed.add(slug.lower())
    result = {}
    for key, row in records.items():
        if row.get("status") != "published":
            continue
        slug = row["slug"]
        if slug.isascii():
            result[slug] = None
            continue
        code = "a" + hashlib.sha256(("post:" + key).encode()).hexdigest()[:12]
        check(code not in claimed, f"短地址冲突 {code}")
        claimed.add(code)
        if legacy:
            result[slug] = code
        else:
            result[code] = slug
    return result


def backup(root, paths):
    # One permanent baseline, outside release pruning. No extra copy of media bytes.
    target = root / "backups" / "content-index-v1"
    check(not target.is_symlink() and not target.parent.is_symlink(), "备份路径异常")
    if target.exists():
        check((target / "manifest.json").is_file(), "索引备份不完整")
        return
    required = sum(p.stat().st_size for p in paths)
    check(shutil.disk_usage(root).free > required + 64 * 1024**2, "备份空间不足，未修改索引")
    target.parent.mkdir(mode=0o700, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        snapshot = Path(temp) / "snapshot"
        snapshot.mkdir(mode=0o700)
        manifest = {}
        for source in paths:
            check(source.is_file() and not source.is_symlink(), f"非普通索引文件 {source}")
            name = str(source.relative_to(root / "shared" / "data"))
            dest = snapshot / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            payload = source.read_bytes()
            json.loads(payload)
            dest.write_bytes(payload)
            manifest[name] = hashlib.sha256(payload).hexdigest()
        (snapshot / "manifest.json").write_text(json.dumps(manifest, indent=2))
        snapshot.rename(target)
    print(f"已备份索引到 {target}")


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("action", nargs="?", default="plan", choices=["plan", "prepare", "verify", "rollback", "enable"])
    args.add_argument("--root", type=Path, default=Path(os.environ.get("BLOG_APP_ROOT", "/opt/songline-blog")))
    args.add_argument("--public", type=Path)
    opt = args.parse_args()
    root = opt.root.resolve(strict=True)
    data = root / "shared/data"
    posts = root / "shared/content/posts"
    check(data.is_dir() and data.resolve() == data, "请核对 shared/data 的路径")
    for sub in ("content", "metrics", "media-categories"):
        check(not (data / sub).is_symlink(), f"数据子目录不能是符号链接 {sub}")
    marker = data / "content/legacy-urls"
    check(not marker.is_symlink(), "兼容标记异常")
    if opt.action in ("rollback", "enable"):
        check(marker.parent.is_dir(), "未发现现有内容目录")
        if opt.action == "rollback":
            if not marker.exists():
                marker.write_text("legacy\n")
        elif marker.exists():
            check(marker.read_text() == "legacy\n", "不是本工具创建的标记，已停止")
            marker.unlink()
        print("已切换网址策略，请重新构建候选版本后再切换。文章、统计和媒体未改写。")
        return
    records, articles = read_records(data, "content/articles.json")
    _, views = read_records(data, "metrics/views.json")
    mapping = routes(records, marker.exists())
    print(f"公开文章 {len(mapping)} 篇，双地址兼容 {sum(bool(x) for x in mapping.values())} 篇")
    if opt.action == "plan":
        for target, old in mapping.items():
            if old:
                print(f"/posts/{old}/ → /posts/{target}/")
        active = {r.get("slug") for r in records.values()}
        for path in sorted(posts.glob("*/index.md")):
            if path.parent.name not in active:
                print(f"未关联文章，需人工核对（仅报告） {path.parent.name}")
        return
    if opt.action == "prepare" and articles:
        paths = [p for p in (articles, views) if p]
        paths.extend(sorted((data / "media-categories").glob("*.json")))
        backup(root, paths)
    if opt.action == "verify":
        public = opt.public or root / "next/build/public"
        for target, old in mapping.items():
            page = public / "posts" / target / "index.html"
            check(page.is_file() and page.stat().st_size, f"公开文章缺失 {target}")
            if old:
                alias = public / "posts" / old
                check((alias / "index.html").is_file() and unquote((alias / "songline-redirect.txt").read_text()) == f"/posts/{target}/", f"旧网址校验失败 {old}")
        print("文章和旧地址校验通过")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except (ValueError, TypeError, AttributeError, OSError) as exc:
        sys.exit(f"索引操作已停止：{exc}")
