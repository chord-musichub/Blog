"""Preview or remove inactive Songline releases. Works from stdin on a full disk."""
import argparse
import fcntl
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time


RELEASE = re.compile(r"[0-9]{14}-(?:[0-9a-f]{7,64}|bundle)(?:-[A-Za-z0-9]{6})?")
SCRATCH = re.compile(r"\.build-[0-9]{14}-[A-Za-z0-9]{6}")
LINKS = ("data", "content/posts", "content/friends", "content/tags")


def protected_paths(root, releases):
    protected = set()
    for name in ("current", "next"):
        link = root / name
        if not os.path.lexists(link):
            if name == "current":
                raise ValueError("缺少 current，拒绝清理")
            continue
        target = link.resolve(strict=True)
        if not link.is_symlink() or target.parent != releases or not target.is_dir():
            raise ValueError(f"{name} 未直接指向发布目录，拒绝清理")
        protected.add(target)
    return protected


def managed_release(path, shared):
    # Support older deployments with links at the root and newer runtime/ links.
    # Never treat an independent copy of runtime data as disposable.
    if not (path / "deploy/release-promote.sh").is_file():
        return False
    for base in (path, path / "runtime"):
        if base.is_symlink() or (base / "content").is_symlink():
            return False
        if any(os.path.lexists(base / key) and not (base / key).is_symlink() for key in LINKS):
            return False
    return any(all((base / key).is_symlink() and
                   (base / key).resolve() == (shared / key).resolve()
                   for key in LINKS) for base in (path, path / "runtime"))


def mounted_paths():
    # Also reject bind mounts, which can have the same device number.
    with open("/proc/self/mountinfo", encoding="utf-8", errors="surrogateescape") as mounts:
        return [Path(re.sub(r"\\([0-7]{3})", lambda m: chr(int(m[1], 8)), line.split()[4]))
                for line in mounts]


def clean(root, apply, keep, previous):
    releases = root / "releases"
    shared = root / "shared"
    if not releases.is_dir() or releases.is_symlink() or not shared.is_dir() or shared.is_symlink():
        raise ValueError("releases 或 shared 目录异常")
    for key in LINKS:
        target = (shared / key).resolve(strict=True)
        if not target.is_dir() or target == releases or releases in target.parents:
            raise ValueError(f"共享目录指向异常：{key}")
    protected = protected_paths(root, releases)
    previous = Path(previous).resolve(strict=True) if previous else None
    mounts = mounted_paths()
    cutoff = time.time() - 86400
    retained = 0
    selected = []
    for path in sorted(releases.iterdir(), reverse=True):
        if path in protected or path.is_symlink() or not path.is_dir():
            continue
        if any(path == mount or path in mount.parents for mount in mounts):
            print("跳过挂载目录", path)
            continue
        if RELEASE.fullmatch(path.name):
            if not managed_release(path, shared):
                print("跳过无法确认数据归属的目录", path)
                continue
            if (path / "blog-admin").is_file() and any(
                    (path / name).is_file() for name in ("build/public/index.html", "published/index.html")):
                if retained < keep:
                    retained += 1
                    continue
            elif path.stat().st_mtime >= cutoff:
                continue
        elif SCRATCH.fullmatch(path.name) and path.stat().st_mtime < cutoff:
            # Only the temporary Git checkout, never a bundle or a backup.
            if any(child.name != "source" for child in path.iterdir()):
                continue
            source = path / "source"
            if os.path.lexists(source) and (source.is_symlink() or not (source / ".git").is_dir()):
                continue
            if any(os.path.lexists(base / key) for base in (source, source / "runtime") for key in LINKS):
                continue
        else:
            continue
        if path != previous:
            selected.append(path)
    print(f"保护 {', '.join(sorted(p.name for p in protected))}，另保留 {retained} 个历史版本。")
    if previous:
        print("上一正式版受保护", previous)
    before = shutil.disk_usage(releases).free
    for path in selected:
        print("清理" if apply else "预览", path, flush=True)
        if apply:
            if protected_paths(root, releases) != protected or path.is_symlink():
                raise ValueError(f"版本引用发生变化，已停止：{path}")
            shutil.rmtree(path)
    free = shutil.disk_usage(releases).free
    print(f"共 {len(selected)} 个目录。", f"可用空间 {free // 2**20} MiB。")
    if apply:
        print(f"可用空间变化 {(free - before) // 2**20:+d} MiB。")
    else:
        if selected:
            usage = subprocess.check_output(["du", "-sx", "-B1", "--", *selected])
            estimated = sum(int(line.split()[0]) for line in usage.splitlines())
            print(f"待清理目录约占 {estimated // 2**20} MiB，实际释放量以清理后的磁盘读数为准。")
        print("仅预览，未删除文件。")


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--previous")
    args = parser.parse_args()
    keep = int(os.environ.get("BLOG_KEEP_RELEASES", "5"))
    if keep < 1:
        raise ValueError("BLOG_KEEP_RELEASES 至少为 1")
    root = Path(os.environ.get("BLOG_APP_ROOT", "/opt/songline-blog")).resolve(strict=True)
    # Share the inherited deployment lock or lock the directory without creating a file.
    inherited = Path("/proc/self/fd/9")
    fd = 9 if inherited.exists() and root.samefile(inherited) else os.open(root, os.O_RDONLY | os.O_DIRECTORY)
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    clean(root, args.apply, keep, args.previous)


if __name__ == "__main__":
    try:
        main()
    except BlockingIOError:
        sys.exit("已有发布或清理正在进行。")
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        sys.exit(f"清理中止：{error}")
