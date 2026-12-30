"""Offline regression checks for the one-time Nginx migration."""
import contextlib
import importlib.util
import io
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

DEPLOY = Path(__file__).resolve().parents[1] / "deploy"
SPEC = importlib.util.spec_from_file_location("nginx301", DEPLOY / "install-nginx-301.py")
tool = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(tool)


class Nginx301(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.conf = self.base / "etc/nginx"
        self.conf.mkdir(parents=True)
        self.path = self.conf / "available"
        self.link = self.conf / "enabled"
        self.link.symlink_to(self.path)
        self.dump = f"# configuration file {self.link}:\n"
        self.public = self.base / "current/build/public"
        self.public.mkdir(parents=True)
        (self.base / "current/published").symlink_to("build/public")
        self.target = "/posts/a0b876b6835cb/"
        short = self.public / self.target[1:]
        short.mkdir(parents=True)
        (short / "index.html").write_text("ok")
        self.alias = self.public / "posts/旧标题/songline-redirect.txt"
        self.alias.parent.mkdir()
        self.alias.write_text(self.target)
        example = (DEPLOY / "nginx-blog.songline-blog.com.conf.example").read_text()
        self.example = example.replace("/opt/songline-blog", str(self.base))
        self.original = self.example[:self.example.index("    # Only generated")] + self.example[self.example.index("    location / {\n        # 未找到"):]
        self.path.write_text(self.original)
        self.path.chmod(0o640)
        self.calls = []
        self.fail = None
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
        stack.enter_context(contextlib.redirect_stderr(io.StringIO()))
        stack.enter_context(patch.multiple(tool, ROOT=self.base, NGINX_DIR=self.conf, BACKUPS=self.base,
                                           run=self.run_cmd))
        stack.enter_context(patch.object(tool.time, "sleep"))

    def run_cmd(self, *args):
        self.calls.append(args)
        if args == ("nginx", "-T"):
            return self.dump
        if args == self.fail:
            self.fail = None
            raise subprocess.CalledProcessError(1, args)
        if args[0] == "curl":
            origin, _, path = args[-1].partition("/posts/")
            if path.startswith("%E6%97%A7"):
                if origin == tool.BACKEND or (self.fail != "http" and self.path.read_text() == self.example):
                    return "301 " + origin + self.target + "?songline_check=301"
            return "200 "
        self.assertIn(args, [("nginx", "-t"), ("systemctl", "reload", "nginx"),
                             ("systemctl", "is-active", "--quiet", "nginx")])
        return ""

    def test_preview_install_repeat(self):
        tool.install(False)
        self.assertEqual(self.calls, [("nginx", "-T")])
        self.assertEqual(self.path.read_text(), self.original)
        tool.install(True)
        tool.install(True)
        self.assertEqual(self.path.read_text(), self.example)
        self.assertTrue(self.link.is_symlink())
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o640)
        backups = list(self.base.glob("songline-nginx-301-*/available"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_text(), self.original)
        self.assertEqual(self.calls.count(("systemctl", "reload", "nginx")), 1)

    def test_published_nested_blocks_comments_and_ipv6(self):
        extra = '''    # location /posts/ { } }
    location = /probe { if ($uri) { return 200 "} # ;"; } return 200 ${uri}; }
'''
        def legacy(text):
            return text.replace("current/build/public", "current/published").replace(
                "listen 443 ssl", "listen [::]:443 ssl").replace("    gzip on;", extra + "    gzip on;").replace("\n", "\r\n")
        self.path.write_bytes(legacy(self.original).encode())
        self.assertEqual(tool.plan(self.dump)[2], legacy(self.example))

    def test_conflicts_stop_without_writing(self):
        for content in [self.original * 2, self.original.replace("443 ssl", "8443 ssl"),
                        self.original.replace("current/build", "next/build"),
                        self.example.replace("return 418;", "return 403;"),
                        self.original.replace("gzip on;", "location /posts/ { deny all; }"),
                        self.original.replace("gzip on;", "location @songline_post_redirect { return 404; }"),
                        self.original.replace("try_files $uri $uri/ =404;", "deny all;")]:
            with self.subTest(config=content[:15]):
                self.path.write_text(content)
                with self.assertRaises(ValueError):
                    tool.install(True)
                self.assertEqual(self.path.read_text(), content)
        self.assertFalse(list(self.base.glob("songline-nginx-301-*")))

    def test_rollback_on_syntax_reload_and_http_failures(self):
        for failure in [("nginx", "-t"), ("systemctl", "reload", "nginx"), "http"]:
            with self.subTest(failure=failure):
                self.fail = failure
                self.calls.clear()
                with self.assertRaises((subprocess.CalledProcessError, ValueError)):
                    tool.install(True)
                self.assertEqual(self.path.read_text(), self.original)
                self.assertEqual(self.calls.count(("nginx", "-t")), 2)
                self.assertEqual(self.calls.count(("systemctl", "reload", "nginx")),
                                 0 if failure == ("nginx", "-t") else 2)

    def test_missing_or_invalid_marker_and_concurrent_edit(self):
        self.alias.write_text("https://example.org/")
        with self.assertRaises(ValueError):
            tool.install(True)
        self.alias.unlink()
        with self.assertRaises(ValueError):
            tool.install(True)
        self.assertFalse(list(self.base.glob("songline-nginx-301-*")))
        self.path.write_text("# concurrent edit")
        with self.assertRaises(ValueError):
            tool.replace(self.path, self.original, self.example)
        self.assertEqual(self.path.read_text(), "# concurrent edit")


if __name__ == "__main__":
    unittest.main()
