# 前端架构

公开站由 Hugo 模板生成页面，共享壳管理主题、导航、资源与切页；页面模块负责各自组件。创作后台使用独立模板和样式，并复用语言与跨文档资源就绪组件。页面功能见[使用指南](FEATURES.md)，性能规则见[加载与性能维护](PERFORMANCE.md)。

共用模块的唯一源码位于 `frontend/shared/`，Go 直接提供后台资源，Hugo 工作区复制同一份文件供公开站使用。

## 资源与样式入口

| 入口 | 职责 |
| --- | --- |
| `frontend/site/layouts/partials/assets/page-styles.html` | 页面实际 CSS 清单与层叠顺序 |
| `frontend/site/layouts/partials/assets/core-scripts.html` | 全站核心脚本 |
| `frontend/site/layouts/partials/theme-preference.html` | 在样式与场景预加载前解析主题，供首屏、切页和主题按钮共用 |
| `frontend/site/layouts/partials/assets/bundle.html` | 在 Hugo 构建时按清单顺序合并公共资源，生成带内容指纹的 URL |
| `frontend/site/layouts/partials/page-specific-scripts.html` | 页面专用脚本及依赖顺序 |
| `frontend/site/static/js/page-modules.js` | 按实际 DOM 补载样式、等待依赖与初始化组件 |
| `frontend/site/layouts/partials/page-navigation-data.html` | route、priority 和小地图坐标的统一配置 |
| `frontend/admin/templates/admin_shared.html` | 后台导航、主题与公共资源 |

主题读取顺序是有效的 `songline-theme`、旧版 `gexian-admin-theme`、浅色默认值。初始化不写入偏好。朋友场景通过 `forceDark` 固定当前画面，下一页预加载仍按目标场景和访客的实际选择取图。

CSS 加载顺序是层叠契约，不能按文件名或大小重排。基础 token 和公共样式先加载，页面样式随后，触屏布局与返回控件按照样式入口中的顺序覆盖。局部更新与直开必须恢复同样的顺序和完整资源版本 URL。

公开页的公共样式按层叠顺序分为 `css/site-base`（基础样式）、`css/site-shell`（导航与过场等）、`css/site-touch`（触屏与隐私提示）、`css/site-controls`（返回控件与多语言）。页面专属样式仍在原位置插入。预加载时避免再引用已合并的单个文件。公共脚本按执行位置分为 `js/site-shell` 和 `js/site-controls`，分别在核心入口和页脚声明。每组只使用同一目录的文件，以保留相对路径。需要独立加载、读取自身地址或依赖特定标签属性的文件继续使用单独的标签。直开先注册页面模块，再由 `page-transition.js` 等待显示所需的模块。

公开页专用代码放在 `frontend/site/static/js/pages/<页面>/` 与 `frontend/site/static/css/pages/<页面>/`，工具代码放在 `tools/` 子目录，新增需要随仓库保存的第三方 JS 时使用 `frontend/site/static/js/vendor/`。公共逻辑才放根目录。后台主样式为 `frontend/admin/static/creator-center.css`。

文章的表格、代码高亮、目录反馈和扩展 Markdown 样式统一位于 `frontend/site/static/css/pages/content/markdown-renderer.css`；直开与动态补载使用同一入口。朋友页共用控件位于 `pages/friends/shared.css`，星图与回忆室仍由各自组件样式维护。不要为同一组件再追加一份兼容补丁文件。

修改组件时同步维护模板、模块注册和样式。检查六级目录、游戏数字和异步状态等动态生成规则；公共 `space-ribbons.js` 提供页面背景轨迹。

星轨在桌面共用一张与视口等大的 Canvas，980 px 及以下使用原静态 SVG；画布不可用、超出尺寸保护或上下文丢失时走动态 SVG。两种渲染器共用 `pathDefs()`。调整变形、漂移或流光的关键帧时，需同步 `drawTrail`、SVG 动画和 `site-effects.css`，用 `starstream-render.browser.cjs` 做时间点对照。不要把星轨和可拖动的头像、连线、回忆轨道合在一起。

## 切页与导航

`page-transition-nav.js` 管理小地图，`page-transition-priority.js` 读取路由优先级，`page-transition-system.js` 管理链接拦截、请求、幕布、内容替换与历史。新增主页面在 `page-navigation-data.html` 配置 route、priority、可见性和网格字段，不维护第二份地图清单。

仅替换 `main.container`，共享导航根据当前页面同步名称与高亮。需要完整文档导航的链接或容器设置 `data-no-page-transition`。公开站到后台使用 `frontend/shared/js/document-transition.js` 的跨文档过渡，后台内部导航由同一入口按需接入 `music-navigation.js`。

后台同账号的工作区切换会保留顶栏、侧栏和播放器。只在整个导航区域退出时解绑的监听器使用 `SonglineDocumentTransition.shellSignal`，随工作区退出的监听器使用 `signal`。常驻脚本通过 `songline:creator-workspace` 初始化新内容。新增后台页面时核对只读路由和本地脚本清单，登录、账号切换和写入操作不参与预读。

站内切页在幕布进入时解析目标 HTML，预热目标主题场景、缺少的同源样式和已声明的页面脚本。资源按完整版本 URL 去重。覆盖完成后才应用样式、替换正文、按依赖顺序执行脚本。星轨等装饰可以稍后就绪，正文、工具主操作和场景仍按原有规则检查。切页结束或失败后释放临时资源提示，请求失败时回退到完整文档导航。

只允许一套转场状态与遮罩。浏览器历史遍历优先于排队导航，不能在 Back/Forward 后用迟到请求覆盖 history。恢复滚动使用 `instant`，用户点击目录保持缓动；异步 Markdown 初始化检查滚动所有权，不能用迟到锚点跳转覆盖历史位置。

切页按遮罩自身的 `transitionend` 推进，方向切换等位移结束，同级淡入淡出等透明度变化结束。子元素、伪元素的事件不参与判断。未收到事件时保留 480 ms 超时保护，减少动态效果时直接推进。覆盖后还需等待 180 ms 才显示转圈提示，图标隐藏时暂停圆环。

## 模块生命周期

1. 在 `page-modules.js` 的 `exports` 与 `dependencies` 中声明就绪 API 和依赖，依赖先于控制器执行。存在 script 标签不等于脚本成功就绪。
2. 页面脚本暴露重复安全的初始化入口，由调度器统一调用；不同时自启动和调度初始化。
3. DOM 判断仅在本次同步扫描内复用；不同待扫描区域合并时保留全部目标，迟到扫描检查代次与节点连接状态。
4. `songline:page-transition-start` 释放离场组件的计时器、帧任务、观察器、全局监听及不能复用的媒体/文件 URL。取消任务使用与创建时配对的 API。
5. `pagehide.persisted` 暂停可恢复任务并保留缓存 DOM 的绑定，`pageshow.persisted` 恢复；永久离开才彻底销毁。
6. 异步下载、FileReader 和渲染回调检查当前任务有效性。Markdown 加入代码块后可扫描阅读区域，但不应误取消区域外仍连接的简介动画。

全站委托使用单例，局部绑定使用 DOM 标记；初始化不能堆积监听。隐藏页面停止视觉循环，恢复仅启动一条帧链。首页推荐、阅读浮动控件、代码复制、音频播放列表和 giscus 都遵循这一边界。

揭幕使用 `readyForReveal` 等待布局与交互模块。阅读量和评论可以独立初始化，加载完成时校验切页代次，共用的 `main.container` 被复用后也不会初始化旧页面。完整 `ready` 仍可等待全部模块。首页音频播放器用首个音源触发元数据解析器加载，音频工具继续在初始化时加载自己的解析依赖。

## 阅读、档案与工具

- `article-reading.js` 与 `article-toc-controls.js` 是文章和 Markdown 预览器共用的目录实现，支持六级标题、安全标签、唯一锚点及重复初始化。
- 阅读浮钮在正文或视口尺寸变化时更新显示阈值，滚动时只比较位置。移动目录第一次展开时生成链接，筛选和再次打开时复用，原目录更新后失效。
- 简介逐字显示按下一次字符变化安排更新，滑出屏幕时暂停光标和文字写入，回来时按原时间轴继续。首页轮播、留言滚动和雪人也跟随可见性暂停，留言详情打开期间暂停列表后续批次。
- 专注钟用绝对截止时间计算剩余时长，看不到时保留到期提醒。打字练习仅暂停经过时间的显示刷新，成绩仍包含完整用时。
- 预览器仍是工具路由与地下场景，本地文件只在浏览器读取；正文、目录和浮动阅读操作复用文章设计。
- 档案与公告共用列表/抽屉，普通档案分页与搜索状态保存在 URL 和 history，公告保留独立内容边界。输入法 composition 期间不筛选、不处理 Escape。
- 音频工具用 `data-page-scene="audio"` 隔离场景，不补载玻璃工具外框或地下背景。`audio-visualizer.js` 编排音源与界面，renderer 管理 Canvas；元数据和绘制依赖先加载。
- 贪吃蛇分离规则与 Canvas 绘制；2048 分离无副作用棋盘引擎、DOM renderer 与控制器。跨模块通过明确 API 协作。
- 朋友星图、回忆时间线与公共轨迹由调度器管理。透镜头像和连线共用投影，拖动/缩放不能造成端点分离。

## 键盘、焦点与布局

地图收起时不参与正文命中和键盘焦点，展开后接收自身交互；拖拽不当作点击。目录与工具按键不能抢占子链接、表单、输入法或 Ctrl/Meta/Alt 快捷键，失焦清除按住状态。

弹窗关闭和页面离场都释放状态；迟到的 close 事件不能隐藏重新打开的弹窗。音频来源面板隐藏、进入或退出纯净展示时将焦点交给可见控件。指针打开手机目录不强制聚焦搜索，键盘打开保留焦点管理。

顶栏与地图桌面/手机共用 DOM，`touch-layout.css` 负责紧凑排布；共享返回控件使用 44px 命中区，文章有局部吸顶样式。公共样式变化应检查深浅主题、桌面/手机、直开/切页、历史返回和减少动态效果，专项入口见[测试指南](TESTING.md)。
