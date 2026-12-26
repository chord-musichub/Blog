# 素材登记册

此登记册只记录由代码仓库维护、可以随版本发布的视觉素材；用户上传和后台配置图片不在此表中。站点拥有著作权的媒体默认采用 [CC BY-NC-SA 4.0](../MEDIA-LICENSE.md)，第三方图标、朋友头像和用户上传内容不自动获得该授权。

## 当前受版本控制的场景素材

| 当前路径 | 使用处 | 归属与后续处理 |
| --- | --- | --- |
| `frontend/site/static/uploads/admin/background/under-ground.png` | 工具页日间地下场景 | `/uploads` 为统一公开媒体根目录。 |
| `frontend/site/static/uploads/admin/background/under-ground-black.png` | 工具页夜间地下场景 | 同上。 |
| `frontend/site/static/uploads/admin/background/tools-underground-soil-light-v1.png` | 工具页日间可延展土层 | 同上。 |
| `frontend/site/static/uploads/admin/background/tools-underground-soil-dark-v1.png` | 工具页夜间可延展土层 | 同上。 |

首页、校园和地下场景在 `frontend/site/static/uploads/admin/background/web-v1/` 使用同尺寸 WebP 网页版。PNG 原图和旧的无损 WebP 继续保留，兼容已有链接。

| 网页版文件名，均以 `.webp` 结尾 | 使用处 |
| --- | --- |
| `qiandai_background`、`qiandai-background-black` | 首页日间、夜间 |
| `ground-background`、`ground-back-black` | 文章与公告日间、夜间 |
| `under-ground`、`under-ground-black` | 工具页日间、夜间 |
| `tools-underground-soil-light-v1`、`tools-underground-soil-dark-v1` | 工具页延展土层 |

8 个文件合计 1,766,154 字节，原无损版本合计 9,955,360 字节。由同名无损素材使用 Sharp 的 `webp({quality:94, effort:6, smartSubsample:true})` 离线编码，libwebp 1.6.0。像素尺寸和透明度不变，RGB 有损，每张图的平均通道绝对误差在 0.78–1.76/255 之间。

更新预设时从无损源重新导出，核对尺寸、透明度和明暗主题，再同步更新 CSS 与 `layouts/partials/scene-resources.html`。部署时已有同名媒体不会被自动覆盖。替换内置素材的站点应同步维护网页版，换版可以使用新目录名。

## 不进入此表的文件

- `frontend/site/static/uploads/admin/` 下未登记的其他公开素材：受版本控制；非 admin 用户目录默认忽略。运行时上传文件写入 `data/media/<用户>/`，由同一 `/uploads/` URL 提供。
- `frontend/site/static/md-source/`：用户提交的 Markdown 源文件。
- `local-only/`：只在本机存在的私密原图或备份，不应成为页面资源。

## 新增素材规则

新建、由代码或后台维护的公开插图与场景素材直接放到 `frontend/site/static/uploads/admin/<模块>/`，并在本文件登记用途与引用页面。只要某个旧上传路径还可能被数据库或公开链接引用，就保留其兼容 URL。
