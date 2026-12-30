# 服务器发布与回滚

本文对应仓库内的 Nginx + systemd 发布模板。路径 `/opt/songline-blog`、服务名和 `blog.songline-blog.com` 是模板示例；部署其他实例时同步调整环境文件、服务与代理配置。首次本地运行请看[本地指南](LOCAL_RUNTIME.md)，备份范围见[数据边界](REPLICA_AND_PRIVACY.md)。

本文针对当前的 Ubuntu 服务器：Nginx 继续负责 HTTPS，博客后台由 systemd 运行。公开站和后台统一使用 `blog.songline-blog.com`：公开内容在 `/`，后台在 `/write/`。旧的 `write.songline-blog.com` 只负责跳转。

## 目录与数据边界

```text
/opt/songline-blog/
├── releases/                 # 每次从 Git 或本地发布包构建出的不可变版本
├── current -> releases/...   # 正在对外服务的稳定版本
├── next -> releases/...      # 仅监听 127.0.0.1:8081 的候选版本
└── shared/                   # 永不提交、不会被发布覆盖的私有运行数据
├── blog-admin.env
    ├── data/                 # 账号、业务 JSON、媒体与 Markdown 源文件
    │   ├── auth/             # users.json、password_resets.json
    │   ├── content/          # articles.json、projects.json、memories.json、tag_urls.json
    │   ├── community/        # friends.json、messages.json
    │   ├── settings/         # site.json、theme.json
    │   ├── metrics/          # views.json
    │   ├── games/            # 各小游戏排行榜
    │   ├── media/
    │   └── md-source/
    ├── content/{posts,friends,tags}/
```

发布目录使用时间、版本和唯一后缀命名；发布包导入前的备份也保留唯一后缀，同一秒内重复操作不会混用版本或覆盖上一份备份。

不要把 `shared/` 放入 Git 仓库，也不要删除旧站 `/opt/gexian-blog-mvp`，直到新版本已稳定运行一段时间。

## 首次准备

以下命令以 root 或 `sudo -i` 执行。先检查编译工具；Go 必须不低于 1.22，Hugo 必须可用：

```bash
git --version
go version
hugo version
```

创建受限运行账号和目录：

```bash
id blog >/dev/null 2>&1 || sudo useradd --system --home /opt/songline-blog --shell /usr/sbin/nologin blog
sudo install -d -o blog -g blog -m 0755 /opt/songline-blog/releases /opt/songline-blog/shared
sudo install -d -o blog -g blog -m 0700 /opt/songline-blog/shared/data
sudo install -d -o blog -g blog -m 0755 /opt/songline-blog/shared/content/posts /opt/songline-blog/shared/content/friends /opt/songline-blog/shared/content/tags
```

将当前线上数据复制到 `shared/`。这是复制，不会改变旧站：

```bash
sudo rsync -a /opt/gexian-blog-mvp/data/ /opt/songline-blog/shared/data/
sudo rsync -a /opt/gexian-blog-mvp/content/posts/ /opt/songline-blog/shared/content/posts/
sudo rsync -a /opt/gexian-blog-mvp/content/friends/ /opt/songline-blog/shared/content/friends/
sudo rsync -a /opt/gexian-blog-mvp/content/tags/ /opt/songline-blog/shared/content/tags/
sudo rsync -a /opt/gexian-blog-mvp/static/uploads/ /opt/songline-blog/shared/data/media/
sudo rsync -a /opt/gexian-blog-mvp/static/md-source/ /opt/songline-blog/shared/data/md-source/
sudo chown -R blog:blog /opt/songline-blog/shared/data /opt/songline-blog/shared/content
```

若其中某个旧目录不存在，先跳过对应的一行即可。

旧服务器如果已经按更早的发布脚本保留了 `shared/static/`，也不必删除它。首次运行新版本时可以临时保留 `RUNTIME_STATIC_DIR=/opt/songline-blog/shared/static`，服务会只复制 `data/` 中缺失的媒体与 Markdown；确认迁移完成后即可删除该环境变量与旧目录。旧版平铺的 `shared/data/*.json` 在启动时会被一次性移动到上面的分类目录；同名内容冲突时服务会停止迁移而不覆盖任何数据，需先人工处理冲突。

### 早期素材路径兼容

服务在启动构建时自动复制缺失的旧素材、整理运行时 JSON 中的旧图片引用，并使用现存的默认头像。旧 `/uploads/` 地址由媒体路由继续兼容；已有上传文件不会被覆盖。旧 `shared/static/` 的导入仍按上面的 `RUNTIME_STATIC_DIR` 配置完成，无需额外执行素材迁移脚本。

从仓库复制环境示例，填写真实管理员账号、密码与会话密钥。不要把真实文件贴到聊天或提交到 Git：

```bash
git clone https://github.com/chord-musichub/Blog.git /tmp/songline-blog-source
sudo install -o root -g blog -m 0640 /tmp/songline-blog-source/deploy/blog-admin.env.example /opt/songline-blog/shared/blog-admin.env
sudo nano /opt/songline-blog/shared/blog-admin.env
cd /tmp/songline-blog-source
```

`ADMIN_USER` 与 `ADMIN_PASS` 要填写当前仍可登录的管理员凭据；如果故意换成新密码，服务首次启动会同步管理员密码哈希，旧密码将失效。`SESSION_SECRET` 最好沿用旧值以避免所有已登录会话立刻失效；若旧值不可取得，换成新的随机长字符串也可以。

其中域名相关项保持如下即可：

```dotenv
ADMIN_BASE_PATH=/write
PUBLIC_BASE_URL=/
PUBLIC_SITE_URL=https://blog.songline-blog.com
PUBLIC_API_URL=https://blog.songline-blog.com
PUBLIC_CORS_ORIGINS=https://blog.songline-blog.com
```

## 安装 systemd 服务

从刚刚克隆的仓库，或任意已下载的源码副本，复制两个模板并重载 systemd：

```bash
sudo install -m 0644 deploy/blog-admin.service.example /etc/systemd/system/blog-admin.service
sudo install -m 0644 deploy/blog-admin-next.service.example /etc/systemd/system/blog-admin-next.service
sudo systemctl daemon-reload
```

首次发布前，旧的 `blog-admin.service` 仍在占用 `127.0.0.1:8080`；不要启用新稳定服务，先发布候选版本。

## 构建候选版本

在 GitHub 克隆的源码目录中运行：

```bash
sudo bash ./deploy/release-deploy.sh main
sudo systemctl status blog-admin-next.service --no-pager
curl -I http://127.0.0.1:8081/healthz
```

候选实例只监听回环地址的 `8081`，外网无法访问。若失败，查看：

```bash
sudo journalctl -u blog-admin-next.service -n 100 --no-pager
```

首次 Hugo 构建可能需要一到三分钟，发布脚本默认等待四分钟。若服务器较慢，可临时加上 `BLOG_HEALTH_WAIT_SECONDS=360`。普通 `/healthz` 仅表示进程可响应。发布脚本还检查 `/healthz?startup=1` 和非空首页，首次 Hugo 构建失败会返回 503 并立即终止等待。此标记只反映本次进程启动，排除故障后重新构建候选版。若当前进程日志可用，脚本会一并输出构建错误。

## 磁盘满时清理历史版本

在**本地项目根目录**执行，使用项目已有的 `server` SSH 远端和服务器的 Python 3。脚本从标准输入运行，不需要先推送、在服务器安装脚本或重启服务。首次清理前请等旧版发布命令退出，期间不要手动切换链接或回滚。

```bash
bash deploy/push-server.sh --prune-preview
```

先核对保护的版本、待删除路径和预计占用。确认不要这些历史版本后，再执行以下命令。此操作不可撤销，会按当时的目录和链接重新计算清单。

```bash
bash deploy/push-server.sh --prune-apply
```

清理完成后会显示磁盘可用空间。若仍不足，在服务器运行 `df -h /opt/songline-blog /tmp`、`df -i /opt/songline-blog` 和 `du -xhd1 /opt/songline-blog` 检查其他占用，不要删除 `shared/` 或强制提升未构建完成的候选版。空间恢复后，将本地部署改动提交到 main，按下方常规流程重新发布即可。

- 正式版通过启动检查后自动清理。候选构建、切换失败和回滚不触发清理。清理出错会警告，不撤销已成功的切换。
- 保护 `current`、`next` 指向的版本，另按目录名中的 UTC 时间保留最近 5 个有程序和首页的历史版本。自动清理还保护刚替换的正式版。只识别约定命名、具备发布脚本并链接共享数据的目录，兼容旧版目录结构。未完成的非活动版本和可识别的 `.build-*` 临时克隆在 24 小时后才可清理。跳过挂载目录、独立数据、未知目录、`.bundle-*` 及备份。清理和新版发布使用同一把目录锁。
- `songline-blog-update` 拉取前要求 `/tmp` 至少有 512 MiB 可用，发布目录拉取前及构建前默认至少有 2048 MiB 可用。门槛不保证足够容纳任意大小的发布包或运行数据。可在服务器运行发布命令时设置 `BLOG_MIN_FREE_MIB` 和 `BLOG_KEEP_RELEASES`（至少 1）。部署脚本读取调用进程的环境，不读取服务的 `blog-admin.env`。
- 新版上线后也能在服务器直接运行 `sudo python3 -I -B /opt/songline-blog/current/deploy/prune-releases.py` 预览。追加 `--apply` 才实际清理。

## 配置 Nginx 与首次切换

将 `deploy/nginx-blog.songline-blog.com.conf.example` 的路由部分合并到当前 Nginx 配置。务必保留现有已经生效的 `ssl_certificate` 与 `ssl_certificate_key` 路径；此时只测试配置，先不要 reload，因为 `current` 尚未建立：

```bash
sudo nginx -t
```

配置中公开站的根目录必须为：

```nginx
root /opt/songline-blog/current/build/public;
```

随后在候选版本目录中执行提升脚本。它会停止候选服务、原子切换 `current` 链接、重启新稳定服务并执行健康检查；启动失败会自动回到上一稳定版本。新服务健康后，再 reload Nginx：

```bash
sudo bash /opt/songline-blog/next/deploy/release-promote.sh
sudo systemctl reload nginx
curl -I http://127.0.0.1:8080/healthz
```

首次切换时不要手动停止旧服务；提升脚本会在新的 `current` 链接准备好后，通过同名的 `blog-admin.service` 完成重启，因此公开站只会有一次很短的切换。

完成首次提升后启用开机自启：

```bash
sudo systemctl enable blog-admin.service
```

最后验证：

```bash
curl -I https://blog.songline-blog.com/
curl -I https://blog.songline-blog.com/write/login
```

## IndexNow 自动推送

按本文部署后，指向 `releases/<版本>` 的 `current` 正式实例默认启用自动推送，已有的环境文件无须补密钥。候选版本、8081 端口和普通本地运行默认不推送。其他正式部署（含 Docker）可设置 `INDEXNOW_ENABLED=true`，关闭用 `INDEXNOW_ENABLED=false`，修改环境后重启对应服务。请配置可公开访问的域名，沿用 Hugo 的 `--baseURL`、`PUBLIC_SITE_URL`、站点设置的优先级。

- 首次成功构建记录站点地图内的公开 HTML 页面，只通知首页。以后根据实际内容变化提交新增、变更和移除的网址。更换域名会重建记录。
- 程序自动在公开站根目录放置 `<key>.txt` 验证文件。快照和待推送记录保存在 `DATA_DIR/settings/indexnow.json`，备份时随数据目录保留，不要将这个 JSON 放进公开目录。
- 首次入队后等待 3 秒合并提交，单批最多 10000 个网址。遇到网络错误、HTTP 408、429 或服务器错误，依次按 1、5、30 分钟退避重试，服务端要求更久时遵守 Retry-After。失败项会保留到下次成功构建。检查 `journalctl -u blog-admin.service -n 100 --no-pager | grep IndexNow` 和后台「站点信息」中的接收时间。HTTP 200 或 202 只表示已接收，不保证收录或立即更新。
- 已有 Nginx 如果使用 `try_files $uri $uri/ /index.html;`，请在公开站的 `location /` 中替换成下面两行。这样删除的文章仍可展示首页内容，HTTP 状态为 404。保留其他代理及证书配置，执行 `sudo nginx -t && sudo systemctl reload nginx` 后检查首页和校验文件返回 200，已删除的文章返回 404。单独发布博客程序不会更新系统 Nginx 配置。

```nginx
try_files $uri $uri/ =404;
error_page 404 /index.html;
```

参考 [IndexNow 协议](https://www.indexnow.org/documentation)和[自动提交指南](https://www.indexnow.org/faq)。

## 从本地直接推送到服务器

适合本地能通过 SSH 访问服务器、服务器无法连接 GitHub 的情况。沿用上面的 Nginx、systemd、Go、Hugo 和 `shared/` 配置，服务器需有 Git 和 `flock`。此脚本按已有的 root SSH 登录方式编写。仅对自己管理的可信主机和审查过的提交使用，发布脚本会以 root 身份执行。

第一次在本地仓库添加独立远端。已配置 `server` 时只需核对地址，不要重复添加。主机也可以用本机 SSH 配置里的别名。

```bash
git remote add -t main server root@你的服务器:/root/songline-blog.git
git remote get-url --push server
```

### 一键同步 GitHub 并发布

确认 `origin` 指向 GitHub、`server` 指向部署服务器。先把需要发布的改动提交到本地 `main`，在项目根目录执行：

```bash
bash deploy/publish.sh
```

这条命令会**切换正式版**。第一次验证环境时可以用 `bash deploy/publish.sh --candidate`，它仍推送到 GitHub 和服务器，但只启动候选版。

脚本在启动时固定本地 `main` 的提交号，两端并行推送同一提交。它不会自动提交工作区文件，也不会改变 Git 的默认远端。服务器端复用下方的直推流程、健康检查和回滚机制。

- GitHub 使用已配置的非交互凭据，默认限时 45 秒。慢网络可用 `BLOG_GITHUB_TIMEOUT_SECONDS=120 bash deploy/publish.sh`。本地需要 GNU `timeout` 来限制 GitHub 推送时间。
- GitHub 不可用、认证失败或超时都不阻止服务器发布。脚本最后分别显示两端结果，退出状态以服务器发布为准。
- 若只有 GitHub 未同步，照终端输出的 `git push origin <本次提交号>:refs/heads/main` 补推即可，无需再次部署。若远端已有新提交，先核对分支差异，避免强制推送覆盖他人的工作。
- 若服务器失败，已经推到 GitHub 的提交会保留。先检查服务器日志和当前版本，再决定是否重试。

### 仅更新服务器

在本地项目根目录运行下面任意一种命令。双端发布和单独直推首次运行时都会在服务器创建私有裸仓库，之后复用它。登录密码只在本地 SSH 提示中输入。

| 本地命令 | 服务器动作 |
|---|---|
| `bash deploy/push-server.sh` | 只接收本地 `main` 的提交，不切换服务 |
| `bash deploy/push-server.sh --candidate` | 推送并从服务器本地仓库构建 `next`，检查 8081，保留当前正式版 |
| `bash deploy/push-server.sh --promote` | 重新推送并构建，验证后切换正式版，沿用原有失败回滚机制 |

首次建议用 `--candidate`。需在本地预览时，另开终端运行 `ssh -N -L 18081:127.0.0.1:8081 root@你的服务器`，打开 `http://127.0.0.1:18081/`。确认后，如需直接提升已检查的候选版，先核对 `next` 仍指向刚才的版本，再执行以下命令。不要同时运行多个发布流程。

```bash
ssh root@你的服务器 'readlink -f /opt/songline-blog/next'
ssh root@你的服务器 'bash /opt/songline-blog/next/deploy/release-promote.sh'
```

初始化后也可单独执行 `git push server main`。该操作不会触发发布，也不会推送到 GitHub。`git push origin main` 仍单独更新 GitHub。首次推送会传输 `main` 可达的 Git 历史，后续只传缺少的对象。不要把密码或运行数据提交到历史中。

候选构建读取推送提交中的 `deploy/server-update.sh`，将源码地址指定为 `file:///root/songline-blog.git`。如果要启用本次新增的提交号校验，先把更新后的脚本提交到 `main`。单独在服务器运行原来的 `songline-blog-update` 默认仍访问 GitHub。此流程复用线上 `shared/`，不会用本机的动态数据替换线上文章、账号或上传文件。完整发布包会替换线上数据，日常代码迭代无需使用。

## 日常更新与回滚

当前 Go 构建使用项目内的 `vendor/` 依赖，不再访问 `proxy.golang.org`。发布时必须将 `vendor/`、`go.mod`、`go.sum` 和源码一起提交/推送；Git 拉取及服务器工具安装仍需要网络。旧发布版本不自动获得此修复，不能仅更新本机文件后直接期待服务器生效。

已安装迭代入口时，优先使用：

```bash
sudo songline-blog-update
```

入口脚本拉取一次源码，再将该干净临时克隆交给同版本发布脚本构建，避免重复下载和两次拉取之间的分支变化。检查候选页面后，使用下方的提升命令切换。需要自动切换时可使用 `sudo songline-blog-update --promote`，成功后会更新服务器上的迭代入口。

如果停在「正在拉取」，可以先结束卡住的命令。此仓库可公开读取，下面的命令用 HTTPS 构建候选版本，绕过默认的 SSH 连接。私有仓库仍需使用有权限的凭据。

```bash
sudo env BLOG_REPOSITORY_URL=https://github.com/chord-musichub/Blog.git songline-blog-update --ref main
```

新版脚本显示 Git 下载进度。默认 SSH 连接等待上限为 12 秒，整次拉取上限为 600 秒。慢线路可通过 `BLOG_GIT_CLONE_TIMEOUT=900s` 调整整次拉取上限。

从更早的入口升级时，可在切换完成后安装新版入口，之后的迭代才使用单次拉取流程：

```bash
sudo install -m 0755 /opt/songline-blog/current/deploy/server-update.sh /usr/local/sbin/songline-blog-update
```

未安装迭代入口时，也可以直接运行发布脚本，它仍自行拉取源码：

```bash
sudo bash ./deploy/release-deploy.sh main
sudo bash /opt/songline-blog/next/deploy/release-promote.sh
```

若新版本上线后发现问题，找出上一版本目录并切回：

```bash
readlink -f /opt/songline-blog/current
ls -1dt /opt/songline-blog/releases/*
sudo ln -sfn /opt/songline-blog/releases/<上一版本目录> /opt/songline-blog/current
sudo systemctl restart blog-admin.service
sudo systemctl reload nginx
```

运行数据位于 `shared/`，所以回滚程序版本不会回滚文章或用户数据。上线前仍建议打包一次 `/opt/songline-blog/shared/` 备份。

## 本地完整发布包（不依赖 GitHub）

当本机网络无法向 GitHub 推送，或希望把当前源码与运行数据作为一个版本整体替换时，使用完整发布包。发布包分为两部分：`source/` 是一个已提交的源码快照，`runtime/` 是 `data/` 与动态 `content/{posts,friends,tags}`。它不会包含 `.git`、`.env`、`local-only/`、Docker 构建产物或旧备份。

先在本机提交希望发布的源码，并停止本地容器避免打包时继续写入数据：

```powershell
docker compose stop
.\deploy\create-release-bundle.ps1
docker compose start
```

脚本会在 `local-only/server-release/` 创建 `.tar.gz`，并输出 SHA256。将该文件上传到服务器：

```powershell
scp .\local-only\server-release\songline-blog-<时间>-<提交>.tar.gz root@<服务器IP>:/opt/songline-blog/backups/
```

在服务器执行包内的构建脚本。它会先编译，再停止旧服务、备份 `shared` 中当前数据、替换运行数据并启动仅本机可见的候选版本：

```bash
ARCHIVE=/opt/songline-blog/backups/songline-blog-<时间>-<提交>.tar.gz
tar -xOzf "$ARCHIVE" source/deploy/release-from-bundle.sh | sudo bash -s -- "$ARCHIVE"
curl -I http://127.0.0.1:8081/healthz
sudo bash /opt/songline-blog/next/deploy/release-promote.sh
sudo systemctl reload nginx
```

完整发布包会以本地 `runtime/` 为准，替换线上动态数据；服务器会在替换前生成 `runtime-before-bundle-*.tar.gz`。因此开始打包后不要再在公开站新增留言、上传或编辑内容，除非这些改动也已同步回本地。

## 目录版本兼容

新发布版本在 `runtime/` 下链接服务器原有 `shared/data` 和 `shared/content`，共享数据不搬迁。公开输出统一到 `build/public/`；发布脚本创建 `published -> build/public` 兼容链接，因此旧 PUBLIC_DIR 和旧代理配置可以继续使用。更新代理时再切换到本文的新路径，回滚时核对目标版本的输出目录。

## 固定文章网址与存量兼容

日常升级沿用 Git 迭代流程。首次升级建议先构建候选版，核对旧链接，再提升。不要拿本地发布包覆盖线上数据，`release-from-bundle.sh` 的用途是整套替换运行数据。

```sh
sudo songline-blog-update
sudo python3 -I -B /opt/songline-blog/next/deploy/content-index.py plan
sudo python3 -I -B /opt/songline-blog/next/deploy/content-index.py verify
sudo bash /opt/songline-blog/next/deploy/release-promote.sh
```

- `plan` 只读，列出当前已发布的中文路径和对应短地址，也报告没有关联记录的文章目录。手写 Hugo 文章和旧文件可能都在此列，不能凭标题自动删除或合并。确实需要核对历史残留时，管理员仍可直接访问 `/write/admin/publication-repair`。
- Git 候选构建自动执行 `prepare`。首次发现文章库时，将文章、阅读量和已有媒体分类与显示名索引备份到 `/opt/songline-blog/backups/content-index-v1/`，仅保留这份初始快照。此目录有私有草稿，不能公开。它不含图片、音频、视频和账号数据，定期全站备份仍应包含 `shared/`。如果部署目录不同，给脚本传入 `--root`。
- 候选构建结束及提升前都会核对正式页面和兼容入口。数据冲突、备份空间不足、已发布页面或旧地址缺失时会终止。构建期间请避免同时编辑或发布。候选版与正式版共用运行数据。
- 现有规范英文地址保留。中文地址使用基于原文章 ID 计算的固定短地址。原稿目录、原 Markdown 和媒体路径不搬家。旧路径、编码路径和新路径共享阅读量，沿用原计数键，避免批量改写历史数据。评论沿用原 ID。没有文章 ID 的手写页面保留原路径。已删除的文章和无法关联的更早历史地址不会自动复活。
- 新上传使用自动文件名，原名保留在媒体库，修改显示名和分类都不会改网址。标签只在建站和正常编辑时规范化，不扫描改写全部原稿。推荐只用已发布标签和本次输入的标题、正文，不请求第三方。

### 旧网址跳转

未安装规则时，旧链接仍可通过静态跳转页打开。若使用本项目的 Nginx 部署，**将支持短网址的新版提升到 current 后**，在服务器上执行一次即可启用 HTTP 301。省略 `--apply` 可以只预览。

```sh
sudo python3 -I -B /opt/songline-blog/current/deploy/install-nginx-301.py --apply
```

脚本从 `nginx -T` 查找 `/etc/nginx` 下唯一匹配 `blog.songline-blog.com` 的 HTTPS 站点，支持 `current/build/public` 和旧的 `current/published`。它从正式版挑选一条旧链接，先检查 8080 服务和目标文章，再将原配置备份到 `/var/backups/songline-nginx-301-*/`。只有带跳转标记的文章会走后台，普通文章继续由 Nginx 静态提供。

写入后脚本执行 `nginx -t`，平滑重载，并通过本机 HTTPS 核对跳转目标、查询参数、目标文章、首页和文章索引。测试、重载或验收失败会尝试恢复原配置。若文件已被其他人修改，脚本会停止覆盖，输出中保留备份位置。验收绕过 CDN，若公网还有缓存，可用 `curl -I` 再检查一条旧链接。

已有完整规则时只验收，不重复安装。若存在冲突、正在发布、已开启旧网址回退或没有可验收的旧文章，脚本会停止。自定义部署可参照 `deploy/nginx-blog.songline-blog.com.conf.example` 的两个文章跳转区块。Caddy 部署使用对应的 Caddyfile。若回退到完全不支持短网址的旧程序，应同时恢复旧代理配置。

### 保留短链接的回退

若需恢复中文地址为主地址，使用当前新版内置的兼容模式。避免直接还原旧的文章或统计文件覆盖新投稿和访问量。先结束正在运行的发布操作，再执行下列命令。

```sh
sudo python3 -I -B /opt/songline-blog/current/deploy/content-index.py rollback
sudo songline-blog-update
sudo bash /opt/songline-blog/next/deploy/release-promote.sh
```

`rollback` 仅写入 `shared/data/content/legacy-urls` 标记，下一次构建生效，已经分享的短地址会临时跳回原路径。使用 `enable` 替换 `rollback` 并重新构建可恢复。该标记只影响有中文旧地址的文章。若首次升级尚未提升，请使用 `next/deploy/content-index.py`。回退与重新启用期间都应使用支持这套标记的版本。
