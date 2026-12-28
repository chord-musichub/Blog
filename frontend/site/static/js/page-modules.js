(function(){
  'use strict';

  var VERSION = '20.20.6';
  try{
    var sourceURL = new URL((document.currentScript && document.currentScript.src) || '', window.location.href);
    VERSION = sourceURL.searchParams.get('v') || VERSION;
  }catch(e){}
  var loaded = Object.create(null);
  var loading = Object.create(null);
  var pageGeneration = 0;
  var parallaxDisabled = window.matchMedia('(max-width:980px), (prefers-reduced-motion: reduce)');

  function ensureStylesheet(id, href){
    if(document.getElementById(id)) return;
    var style = document.createElement('link');
    style.id = id;
    style.rel = 'stylesheet';
    style.href = href + '?v=' + encodeURIComponent(VERSION);
    document.head.appendChild(style);
  }

  function syncPageStyles(root){
    var path = window.location.pathname || '';
    var isAudioStudio = path.indexOf('/tools/audio-visualizer/') === 0 || !!query(root, '[data-audio-visualizer]');
    if(query(root, '[data-article-comments]')) ensureStylesheet('songline-article-comments-style', '/css/pages/content/article-comments.css');
    // /posts/ 是档案列表，不是阅读页；用实际阅读容器判断可避免把文章阅读规则
    // 注入归档页，尤其是在无刷新过场后造成列表样式被污染。
    var isArticleSurface = path.indexOf('/tools/markdown-previewer/') === 0 || !!query(root, '.markdown-body, [data-article-renderer="songline-markdown"]');
    var isToolsPage = path.indexOf('/tools/') === 0 || !!query(root, '.tools-grid, .tool-card, .md-tool-layout, [data-snake-game], [data-game-2048]');
    var isSearchSurface = !isAudioStudio && (path === '/tools/' || path === '/' || path.indexOf('/posts/') === 0 || path.indexOf('/friends/') === 0 || !!query(root, '[data-content-archive], [data-search-submit], [data-tools-search], .home-friends-section'));
    if(isArticleSurface){
      ensureStylesheet('songline-markdown-renderer-style', '/css/pages/content/markdown-renderer.css');
    }
    if(isToolsPage && !isAudioStudio){
      ensureStylesheet('songline-tool-shared-style', '/css/tool-shared.css');
      ensureStylesheet('songline-tool-detail-shell-style', '/css/tools/detail-shell.css');
    }
    if(isSearchSurface){
      ensureStylesheet('songline-search-overrides-style', '/css/site-search-overrides.css');
    }
    if(path.indexOf('/tools/random-number/') === 0 || !!query(root, '[data-random-tool], .random-tool-panel')){
      ensureStylesheet('songline-random-number-style', '/css/tools/random-number.css');
    }
    if(path.indexOf('/tools/markdown-previewer/') === 0 || !!query(root, '[data-md-tool], .md-tool-layout')){
      // 动态换页时明确维持与服务端直开一致的层级顺序。
      ensureStylesheet('songline-article-reader-style', '/css/pages/content/article-reader.css');
      ensureStylesheet('songline-reader-floating-controls-style', '/css/pages/content/reader-floating-controls.css');
      ensureStylesheet('songline-markdown-previewer-style', '/css/tools/markdown-previewer.css');
      ensureStylesheet('songline-posts-campus-scene-style', '/css/pages/posts/campus-scene.css');
      ensureStylesheet('songline-tool-detail-shell-style', '/css/tools/detail-shell.css');
    }
    if(path.indexOf('/tools/audio-visualizer/') === 0 || !!query(root, '[data-audio-visualizer], .audio-visualizer-page')){
      // 与服务端直开页面保持一致：后面的样式层覆盖前面的历史规则。
      ensureStylesheet('songline-audio-foundation-style', '/css/tools/audio-visualizer-foundation.css');
      ensureStylesheet('songline-audio-interface-style', '/css/tools/audio-visualizer-interface.css');
      ensureStylesheet('songline-audio-stage-style', '/css/tools/audio-visualizer-stage.css');
      ensureStylesheet('songline-audio-playback-style', '/css/tools/audio-visualizer-playback.css');
    }
    [
      ['songline-snake-style', '/tools/snake/', '[data-snake-game], .snake-tool-panel', '/css/tools/snake.css'],
      ['songline-2048-style', '/tools/2048/', '[data-game-2048], .tool-2048-page', '/css/tools/game-2048.css'],
      ['songline-gacha-style', '/tools/gacha/', '[data-gacha], .gacha-tool-panel', '/css/tools/gacha.css'],
      ['songline-reaction-style', '/tools/reaction-test/', '[data-reaction-test], .reaction-test-page', '/css/tools/reaction-test.css'],
      ['songline-flappy-style', '/tools/flappy-bird/', '[data-flappy-bird], .flappy-bird-page', '/css/tools/flappy-bird.css'],
      ['songline-typing-style', '/tools/typing-practice/', '[data-typing-practice], .typing-page', '/css/tools/typing-practice.css'],
      ['songline-focus-style', '/tools/focus-timer/', '[data-focus-timer], .focus-timer-page', '/css/tools/focus-timer.css']
    ].forEach(function(style){
      if(path.indexOf(style[1]) === 0 || !!query(root, style[2])){
        ensureStylesheet(style[0], style[3]);
      }
    });
    if(query(root, '.tool-detail-surface')){
      ensureStylesheet('songline-tool-detail-shell-style', '/css/tools/detail-shell.css');
      ensureStylesheet('songline-tool-detail-layout-style', '/css/tools/detail-layout.css');
    }
    if(query(root, '[data-tool-actionbar]')){
      ensureStylesheet('songline-tool-dialog-style', '/css/tools/tool-dialog.css');
    }
  }

  var modules = [
    {
      key:'tool-controls', src:'/js/tool-controls.js?v=' + VERSION,
      test:function(root){ return !!query(root, '[data-tool-actionbar]'); },
      init:function(root){ window.SonglineInitToolControls(root || document); }
    },
    {
      key:'article-reading', src:'/js/article-reading.js?v=' + VERSION,
      test:function(root){ return !!query(root, '.article-shell'); },
      init:function(){}
    },
    {
      key:'article-heading', src:'/js/article-heading.js?v=' + VERSION,
      test:function(root){ return !!query(root, '[data-article-summary]'); },
      init:function(root){ window.SonglineInitArticleHeading(root || document); }
    },
    {
      key:'article-toc-controls', src:'/js/article-toc-controls.js?v=' + VERSION,
      test:function(root){ return !!query(root, '.article-shell'); },
      init:function(root){ window.SonglineInitArticleToc(root || document); }
    },
    {
      key:'home-parallax', src:'/js/pages/home/scene-parallax.js?v=' + VERSION,
      test:function(root){ return !parallaxDisabled.matches && document.body.dataset.pageKind === 'home' && !!query(root, '[data-home-parallax]'); },
      init:function(){ window.SonglineInitHomeParallax(); }
    },
    {
      key:'desktop-pet', src:'/js/desktop-pet.js?v=' + VERSION,
      test:function(root){ return !!query(root, '[data-desktop-pet]'); },
      init:function(root){ window.SonglineInitDesktopPet(root || document); }
    },
    {
      key:'random-number', src:'/js/tools/random-number.js?v=' + VERSION,
      test:function(root){ return !!query(root, '[data-random-tool]'); },
      init:function(root){ window.SonglineInitRandomNumber(root || document); }
    },
    {
      key:'gacha', src:'/js/tools/gacha.js?v=' + VERSION,
      test:function(root){ return !!query(root, '[data-gacha-tool]'); },
      init:function(root){ window.SonglineInitGacha(root || document); }
    },
    {
      key:'focus-timer', src:'/js/tools/focus-timer.js?v=' + VERSION,
      test:function(root){ return !!query(root, '[data-focus-timer]'); },
      init:function(root){ window.SonglineInitFocusTimer(root || document); }
    },
    {
      key:'markdown-renderer', src:'/js/markdown-renderer.js?v=' + VERSION,
      test:function(root){ return !!query(root, '[data-md-tool]'); },
      init:function(){}
    },
    {
      key:'markdown-previewer', src:'/js/tools/markdown-previewer.js?v=' + VERSION,
      test:function(root){ return !!query(root, '[data-md-tool]'); },
      init:function(root){ window.SonglineInitMarkdownPreviewer(root || document); }
    },
    {
      key:'space-ribbons',
      // The decorative trails already start at idle, after the scene is usable.
      blocksReveal:false,
      src:'/js/space-ribbons.js?v=' + VERSION,
      test:function(){
        // 行星轨迹仍是现用背景；仅在可见场景且未要求减少动画时加载。
        var page = document.body.dataset;
        return page.pageKind !== 'home' && page.pageSection !== 'posts' && page.pageSection !== 'tools' &&
          page.pageScene !== 'tools' && page.pageScene !== 'audio' && page.pageLayout !== 'tools' && page.pageLayout !== 'site-notice' &&
          !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      },
      init:function(){ if(window.SonglineInitSpaceRibbons) window.SonglineInitSpaceRibbons(); }
    },
    {
      key:'views',
      blocksReveal:false,
      src:'/js/views.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '.real-views[data-view-path]');
      },
      init:function(root){
        if(window.SonglineInitViews) window.SonglineInitViews(root || document);
      }
    },
    {
      key:'home-recommendations',
      src:'/js/pages/home/recommendations.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '[data-home-recommendations]');
      },
      init:function(root){
        if(window.SonglineInitHomeRecommendations) window.SonglineInitHomeRecommendations(root || document);
      }
    },
    {
      key:'home-message-board',
      src:'/js/pages/home/message-board.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '[data-home-panel]');
      },
      init:function(root){
        if(window.SonglineInitHomeMessageBoard) window.SonglineInitHomeMessageBoard(root || document);
      }
    },
    {
      key:'markdown-code-tools',
      src:'/js/markdown-code-tools.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '.markdown-body pre, .preview pre, .md-live-preview pre');
      },
      init:function(root){
        if(window.SonglineEnhanceMarkdown) window.SonglineEnhanceMarkdown(root || document);
      }
    },
    {
      key:'article-comments',
      blocksReveal:false,
      src:'/js/pages/content/article-comments.js?v=' + VERSION,
      test:function(root){ return !!query(root, '[data-article-comments]'); },
      init:function(root){ window.SonglineInitArticleComments(root || document); }
    },
    {
      key:'search-utils',
      src:'/js/search-utils.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '[data-search-submit], [data-tools-search]');
      },
      init:function(){}
    },
    {
      key:'search',
      src:'/js/search.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '[data-search-submit], [data-tools-search]');
      },
      init:function(root){
        if(window.SonglineInitSearch) window.SonglineInitSearch(root || document);
      }
    },
    {
      key:'friend-galaxy',
      // 与服务端直开页面共用当前资源版本；固定版本号会让 AJAX 进入朋友页时
      // 命中旧缓存，导致新坐标逻辑没有真正执行。
      src:'/js/pages/friends/galaxy.js?v=' + VERSION + '&friends=22.15',
      test:function(root){
        return !!query(root, '[data-friend-galaxy]');
      },
      init:function(root){
        if(window.SonglineInitFriendGalaxy) window.SonglineInitFriendGalaxy(root || document);
      }
    },
    {
      key:'memory-room',
      src:'/js/pages/friends/memories.js?v=' + VERSION,
      test:function(root){ return !!query(root, '[data-memory-room]'); },
      init:function(root){ if(window.SonglineInitMemoryRoom) window.SonglineInitMemoryRoom(root || document); }
    },
    {
      key:'snake-leaderboard',
      src:'/js/tools/snake-leaderboard.js?v=' + VERSION,
      test:function(root){ return !!query(root, '[data-snake-game], .snake-game, .snake-tool-panel, #snake-canvas'); },
      init:function(){}
    },
    {
      key:'snake-renderer',
      src:'/js/tools/snake-renderer.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '[data-snake-game], .snake-game, .snake-tool-panel, #snake-canvas');
      },
      init:function(){}
    },
    {
      key:'snake',
      src:'/js/tools/snake.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '[data-snake-game], .snake-game, .snake-tool-panel, #snake-canvas');
      },
      init:function(root){
        if(window.SonglineInitSnake) window.SonglineInitSnake(root || document);
      }
    },
    {
      key:'2048-engine',
      src:'/js/tools/game-2048-engine.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '[data-game-2048], .tool-2048-page, .game-2048-board');
      },
      init:function(){}
    },
    {
      key:'2048-renderer',
      src:'/js/tools/game-2048-renderer.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '[data-game-2048], .tool-2048-page, .game-2048-board');
      },
      init:function(){}
    },
    {
      key:'2048-leaderboard',
      src:'/js/tools/game-2048-leaderboard.js?v=' + VERSION,
      test:function(root){ return !!query(root, '[data-game-2048], .tool-2048-page, .game-2048-board'); },
      init:function(){}
    },
    {
      key:'2048-audio',
      src:'/js/tools/game-2048-audio.js?v=' + VERSION,
      test:function(root){ return !!query(root, '[data-game-2048], .tool-2048-page, .game-2048-board'); },
      init:function(){}
    },
    {
      key:'2048',
      src:'/js/tools/game-2048.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '[data-game-2048], .tool-2048-page, .game-2048-board');
      },
      init:function(root){
        if(window.SonglineInit2048) window.SonglineInit2048(root || document);
      }
    },
    {
      key:'typing-practice',
      src:'/js/tools/typing-practice.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '[data-typing-practice], .typing-page, .typing-input');
      },
      init:function(root){
        if(window.SonglineInitTypingPractice) window.SonglineInitTypingPractice(root || document);
      }
    },
    {
      key:'flappy-bird',
      src:'/js/tools/flappy-bird.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '[data-flappy-game], .flappy-page, .flappy-canvas');
      },
      init:function(root){
        if(window.SonglineInitFlappyBird) window.SonglineInitFlappyBird(root || document);
      }
    },
    {
      key:'reaction-test',
      src:'/js/tools/reaction-test.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '[data-reaction-test], .reaction-test-page, .reaction-stage');
      },
      init:function(root){
        if(window.SonglineInitReactionTest) window.SonglineInitReactionTest(root || document);
      }
    },
    {
      key:'audio-metadata',
      src:'/js/tools/audio-metadata.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '[data-audio-visualizer], .audio-visualizer-page, .av-canvas');
      },
      init:function(){}
    },
    {
      key:'home-music',
      src:'/js/pages/home/music-player.js?v=' + VERSION,
      test:function(root){
        if(query(root, '[data-home-music]')) return true;
        return !!(savedMusic && !window.__songlineHomeMusicPlayer && document.body.dataset.pageScene !== 'audio');
      },
      init:function(root){
        if(window.SonglineInitHomeMusic){
          window.SonglineInitHomeMusic(document.body.dataset.pageKind === 'home' ? root : document.getElementById('headerMusic'));
        }
      }
    },
    {
      key:'audio-visualizer-renderer',
      src:'/js/tools/audio-visualizer-renderer.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '[data-audio-visualizer], .audio-visualizer-page, .av-canvas');
      },
      init:function(){}
    },
    {
      key:'audio-visualizer',
      src:'/js/tools/audio-visualizer.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '[data-audio-visualizer], .audio-visualizer-page, .av-canvas');
      },
      init:function(root){
        if(window.SonglineInitAudioVisualizer) window.SonglineInitAudioVisualizer(root || document);
      }
    },
    {
      key:'mobile-toc',
      src:'/js/mobile-toc.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '.article-shell, .article-layout, .post-single, .post-layout, nav#TableOfContents, #TableOfContents');
      },
      init:function(root){
        if(window.SonglineInitMobileToc) window.SonglineInitMobileToc(root || document);
      }
    },
    {
      key:'reader-floating-controls',
      src:'/js/reader-floating-controls.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '.article-reader, .article-shell, .article-layout, .post-single, .post-layout, .md-tool-layout, .md-tool-preview, [data-article-renderer="songline-markdown"]');
      },
      init:function(){
        if(window.SonglineNormalizeFloatReadingButtons) window.SonglineNormalizeFloatReadingButtons();
      }
    },
    {
      key:'content-archive',
      src:'/js/pages/archive/index.js?v=' + VERSION,
      test:function(root){
        return !!query(root, '[data-content-archive]');
      },
      init:function(root){
        if(window.SonglineInitContentArchive) window.SonglineInitContentArchive(root || document);
      }
    }
  ];

  var moduleByKey = Object.create(null);
  modules.forEach(function(mod){ moduleByKey[mod.key] = mod; });
  var scanQueries = null, scanQueryRoot = null;

  function query(root, selector){
    root = root || document;
    if(scanQueries && root === scanQueryRoot && scanQueries.has(selector)) return scanQueries.get(selector);
    var found = false;
    try{
      found = !!(root.querySelector && root.querySelector(selector));
    }catch(e){}
    if(!found && root !== document && document.querySelector){
      try{
        found = !!document.querySelector(selector);
      }catch(e){}
    }
    if(scanQueries && root === scanQueryRoot) scanQueries.set(selector, found);
    return found;
  }

  // A DOM script tag is not proof of execution (inert main HTML, failed loads,
  // and still-loading deferred scripts all have tags). Check the exported API.
  var exports = {
    'tool-controls':'SonglineInitToolControls',
    'article-reading':'SonglineReading', 'article-heading':'SonglineInitArticleHeading', 'article-toc-controls':'SonglineInitArticleToc',
    'home-parallax':'SonglineInitHomeParallax', 'desktop-pet':'SonglineInitDesktopPet',
    'random-number':'SonglineInitRandomNumber', 'gacha':'SonglineInitGacha', 'focus-timer':'SonglineInitFocusTimer',
    'markdown-renderer':'SonglineMarkdown', 'markdown-previewer':'SonglineInitMarkdownPreviewer',
    'space-ribbons':'SonglineInitSpaceRibbons', 'views':'SonglineInitViews',
    'home-recommendations':'SonglineInitHomeRecommendations', 'home-message-board':'SonglineInitHomeMessageBoard',
    'markdown-code-tools':'SonglineEnhanceMarkdown', 'search-utils':'SonglineSearchUtils', 'search':'SonglineInitSearch',
    'friend-galaxy':'SonglineInitFriendGalaxy', 'memory-room':'SonglineInitMemoryRoom',
    'snake-leaderboard':'SonglineCreateSnakeLeaderboard', 'snake-renderer':'SonglineCreateSnakeRenderer', 'snake':'SonglineInitSnake',
    '2048-engine':'Songline2048Engine', '2048-renderer':'SonglineCreate2048Renderer',
    '2048-leaderboard':'SonglineCreate2048Leaderboard', '2048-audio':'SonglineCreate2048Audio', '2048':'SonglineInit2048',
    'typing-practice':'SonglineInitTypingPractice', 'flappy-bird':'SonglineInitFlappyBird', 'reaction-test':'SonglineInitReactionTest',
    'audio-metadata':'SonglineAudioMetadata', 'home-music':'SonglineInitHomeMusic',
    'audio-visualizer-renderer':'SonglineCreateAudioVisualizerRenderer', 'audio-visualizer':'SonglineInitAudioVisualizer',
    'mobile-toc':'SonglineInitMobileToc', 'reader-floating-controls':'SonglineNormalizeFloatReadingButtons',
    'content-archive':'SonglineInitContentArchive', 'article-comments':'SonglineInitArticleComments'
  };
  var dependencies = {
    'search':['search-utils'], 'markdown-previewer':['markdown-renderer','article-reading','article-toc-controls'],
    'snake':['snake-leaderboard','snake-renderer'],
    '2048':['2048-engine','2048-renderer','2048-leaderboard','2048-audio'],
    'audio-visualizer':['audio-metadata','audio-visualizer-renderer']
  };
  function isReady(mod){ return !!window[exports[mod.key]]; }
  function initCurrent(mod, root, generation){
    root = root || document;
    if(generation !== pageGeneration || (root !== document && root.isConnected === false)) return;
    mod.init(root);
  }
  function loadScript(mod, root, scanLoads){
    if(scanLoads && scanLoads.has(mod.key)) return scanLoads.get(mod.key);
    var generation = pageGeneration;
    var deps = dependencies[mod.key] || [];
    var task = Promise.all(deps.map(function(key){
      return loadScript(moduleByKey[key], root, scanLoads);
    })).then(function(){ return loadScriptFile(mod, root, generation); });
    if(scanLoads) scanLoads.set(mod.key, task);
    return task;
  }
  function loadScriptFile(mod, root, generation){
    if(generation !== pageGeneration) return Promise.resolve();
    if(loaded[mod.key]){
      initCurrent(mod, root, generation);
      return Promise.resolve();
    }
    if(loading[mod.key]) return loading[mod.key].then(function(){ initCurrent(mod, root, generation); });

    if(isReady(mod)){
      loaded[mod.key] = true;
      initCurrent(mod, root, generation);
      return Promise.resolve();
    }

    loading[mod.key] = new Promise(function(resolve, reject){
    var script = document.createElement('script');
    // Independent enhancements must not delay later ordered scripts.
    script.async = mod.blocksReveal === false;
    script.src = mod.src;
    script.dataset.pageScript = mod.key;
    script.dataset.loadedBy = 'page-modules';
    script.onload = function(){
      loading[mod.key] = false;
      try{
        if(!isReady(mod)) throw new Error('Module API missing: ' + mod.key);
        initCurrent(mod, root, generation);
        loaded[mod.key] = true;
        resolve();
      }
      catch(error){ script.remove(); reject(error); }
    };
    script.onerror = function(){
      loading[mod.key] = false;
      script.remove();
      console.warn('[page-modules] failed to load', mod.key, mod.src);
      reject(new Error('Module failed: ' + mod.key));
    };
    document.head.appendChild(script);
    });
    return loading[mod.key];
  }

  var scanTimer = 0;
  var scanType = '', scanGeneration = 0;
  var pendingRoot = null;
  var activeScans = new WeakMap();

  function mergeRoot(root){
    root = root || document;
    if(!pendingRoot) pendingRoot = root;
    else if(pendingRoot !== root) pendingRoot = document;
  }

  function cancelScheduledScan(){
    scanGeneration++;
    if(scanType === 'runtime') window.SonglineRuntime.cancelIdle('page-modules-scan');
    else if(scanType === 'idle' && window.cancelIdleCallback) window.cancelIdleCallback(scanTimer);
    else if(scanType === 'raf') window.cancelAnimationFrame(scanTimer);
    else if(scanType === 'timer') window.clearTimeout(scanTimer);
    scanTimer = 0; scanType = '';
  }

  function scanNow(root, revealOnly){
    root = root || pendingRoot || document;
    if(pendingRoot && pendingRoot !== root) root = document;
    cancelScheduledScan();
    pendingRoot = null;
    if(root !== document && root.isConnected === false) return Promise.resolve();
    var result = revealOnly ? 'essential' : 'all';
    if(activeScans.has(root)) return activeScans.get(root)[result];
    var now = Date.now();
    if(window.SonglinePageModules) window.SonglinePageModules.lastScanAt = now;
    var generation = pageGeneration;
    var task = Promise.resolve().then(function(){
      if(generation !== pageGeneration || (root !== document && root.isConnected === false)) return {essentials:[], all:[]};
      // Share DOM feature queries only during this synchronous selection pass.
      // Never retain answers across initialization, navigation or injected Markdown.
      var previousQueries = scanQueries, previousRoot = scanQueryRoot, selected;
      scanQueries = new Map(); scanQueryRoot = root;
      try{
        syncPageStyles(root);
        selected = modules.filter(function(mod){ return mod.test(root); });
      }finally{
        scanQueries = previousQueries; scanQueryRoot = previousRoot;
      }
      var scanLoads = new Map();
      var essentials = [];
      var all = selected.map(function(mod){
        var pending = loadScript(mod, root, scanLoads);
        if(mod.blocksReveal !== false) essentials.push(pending);
        return pending;
      });
      return {essentials:essentials, all:all};
    });
    var scan = {
      essential:task.then(function(tasks){ return Promise.all(tasks.essentials); }),
      all:task.then(function(tasks){ return Promise.all(tasks.all); })
    };
    function done(){
      if(activeScans.get(root) === scan) activeScans.delete(root);
    }
    scan.essential.catch(function(){});
    scan.all.then(done, done);
    activeScans.set(root, scan);
    return scan[result];
  }

  function scan(root){
    mergeRoot(root || document);
    cancelScheduledScan();
    var generation = scanGeneration;
    var run = function(){
      if(generation !== scanGeneration) return;
      scanTimer = 0; scanType = '';
      scanNow(pendingRoot || document).catch(function(error){ console.warn('[page-modules]', error); });
    };
    if(window.SonglineRuntime && typeof window.SonglineRuntime.idle === 'function' && typeof window.SonglineRuntime.cancelIdle === 'function'){
      scanType = 'runtime';
      scanTimer = window.SonglineRuntime.idle('page-modules-scan', run, 260);
    }else if(window.requestIdleCallback){
      scanType = 'idle';
      scanTimer = window.requestIdleCallback(run, {timeout: 260});
    }else if(window.requestAnimationFrame){
      scanType = 'raf';
      scanTimer = window.requestAnimationFrame(run);
    }else{
      scanType = 'timer';
      scanTimer = window.setTimeout(run, 0);
    }
  }

  // Prepare a saved song before the first gesture so mobile play() can run
  // synchronously on tap. New visitors still load the header player on demand.
  var musicButton = document.getElementById('headerMusicToggle');
  var savedMusic = false;
  try{ savedMusic = !!musicButton && !!localStorage.getItem('songline-home-music-position'); }catch(e){}
  if(musicButton) musicButton.addEventListener('click', function(){
    var player = window.__songlineHomeMusicPlayer;
    if(player){ player.togglePanel(); return; }
    var panel = document.getElementById('headerMusic');
    var generation = pageGeneration;
    musicButton.disabled = true;
    loadScript(moduleByKey['home-music'], panel).then(function(){
      if(generation === pageGeneration && window.__songlineHomeMusicPlayer){
        window.__songlineHomeMusicPlayer.togglePanel();
      }
    }).catch(function(error){ console.warn('[home-music]', error); })
      .finally(function(){ musicButton.disabled = false; });
  });

  window.SonglinePageModules = {
    scan: scan,
    ready: scanNow,
    readyForReveal:function(root){ return scanNow(root, true); },
    loadAudioMetadata:function(){
      return loadScript(moduleByKey['audio-metadata'], document).then(function(){ return window.SonglineAudioMetadata; });
    },
    loaded: loaded,
    assetVersion: VERSION,
    lastScanAt: 0
  };

  if(document.readyState === 'loading'){
    // 首次直开页面与旧的 defer 自启动保持同一时机；站内换页仍走空闲调度。
    document.addEventListener('DOMContentLoaded', function(){ scanNow(document).catch(function(error){ console.warn('[page-modules]', error); }); });
  }else{
    scanNow(document).catch(function(error){ console.warn('[page-modules]', error); });
  }

  window.addEventListener('pageshow', function(event){ if(event.persisted) scan(document); });
  // A phone-sized first visit has no parallax script to handle a later resize.
  // Once loaded, the component owns its own media-query changes.
  if(parallaxDisabled.addEventListener) parallaxDisabled.addEventListener('change', function(){
    var mod = moduleByKey['home-parallax'];
    if(!isReady(mod) && mod.test(document)) loadScript(mod, document).catch(function(error){ console.warn('[page-modules]', error); });
  });
  window.addEventListener('songline:page-transition-start', function(){
    pageGeneration++;
    activeScans = new WeakMap();
    cancelScheduledScan();
    pendingRoot = null;
  });
  window.addEventListener('songline:page-swap', function(event){
    var root = event.detail && event.detail.root ? event.detail.root : document;
    if(!(event.detail && event.detail.modulesManaged)) scan(root);
  });
})();
