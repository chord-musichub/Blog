(function(){
  function uiText(node, value){
    if(window.SonglineI18n) window.SonglineI18n.setText(node, value);
    else if(node) node.textContent = value;
  }
(function(){
  'use strict';

  var mq = window.matchMedia ? window.matchMedia('(max-width:980px)') : null;
  var drawerId = 'songline-mobile-toc-drawer';
  var fabId = 'songline-mobile-toc-fab';
  var backdropId = 'songline-mobile-toc-backdrop';
  var state = {links:null, source:null, query:null, tracker:null};
  var onDocumentKeydown = null;
  var focusTimer = 0;
  var scrollTimer = 0;

  function isMobile(){
    return !mq || mq.matches;
  }

  function articleRoot(root){
    root = root || document;
    return root.querySelector('.article-shell, .article-layout, .post-single, .post-layout, .single-post, article') || root;
  }

  function findTocSource(root){
    root = root || document;
    var candidates = [
      '.toc-card',
      '.article-toc',
      '.post-toc',
      '.reading-toc',
      'aside.toc',
      'nav#TableOfContents',
      '#TableOfContents',
      '.table-of-contents'
    ];

    for(var i = 0; i < candidates.length; i++){
      var nodes = root.querySelectorAll(candidates[i]);
      for(var j = 0; j < nodes.length; j++){
        var node = nodes[j];
        if(node.dataset && node.dataset.mobileTocUi === '1') continue;
        if(node.querySelector && node.querySelector('a[href^="#"]')) return node;
      }
    }
    return null;
  }

  function collectLinks(source){
    if(!source) return [];
    return Array.from(source.querySelectorAll('a[href^="#"]')).map(function(a){
      var href = a.getAttribute('href') || '';
      var text = (a.textContent || '').replace(/\s+/g, ' ').trim();
      var label = text || href.replace(/^#/, '');
      var link = document.createElement('a');
      link.setAttribute('href', href);
      link.className = 'mobile-toc-item depth-' + getDepth(a);
      link.textContent = label;
      return {href:href, search:label.toLowerCase(), link:link};
    }).filter(function(item){
      return item.href && item.href.length > 1;
    });
  }

  function getDepth(link){
    var depth = 0;
    var li = link.closest ? link.closest('li') : null;
    if(!li) return 1;
    if(li.dataset.tocDepth) return Math.max(1, Math.min(Number(li.dataset.tocDepth) || 1, 6));
    var parent = li.parentElement;
    while(parent){
      if(parent.matches && (parent.matches('ul') || parent.matches('ol'))) depth++;
      parent = parent.parentElement;
      if(parent && parent.matches && parent.matches('.toc-card, .article-toc, .post-toc, .reading-toc, aside.toc, #TableOfContents')) break;
    }
    return Math.max(1, Math.min(depth, 6));
  }

  function stopTracking(){
    if(state.tracker) state.tracker.stop();
    state.tracker = null;
  }

  function removeUi(){
    stopTracking();
    window.clearTimeout(focusTimer);
    window.clearTimeout(scrollTimer);
    focusTimer = scrollTimer = 0;
    state.links = state.query = null;
    [drawerId, fabId, backdropId].forEach(function(id){
      var node = document.getElementById(id);
      if(node) node.remove();
    });
    if(onDocumentKeydown){
      document.removeEventListener('keydown', onDocumentKeydown);
      onDocumentKeydown = null;
    }
    document.documentElement.classList.remove('mobile-toc-open');
  }

  function cleanupLegacyToc(root){
    root = root || document;
    root.querySelectorAll('[data-mobile-toc-toggle], .mobile-toc-toggle').forEach(function(node){
      // 上一版正文流折叠目录按钮，手机端已经由悬浮按钮替代，直接移除避免重复。
      if(node && node.parentNode) node.parentNode.removeChild(node);
    });
    root.querySelectorAll('.mobile-reading-toc').forEach(function(node){
      node.classList.remove('mobile-reading-toc', 'is-open');
    });
    root.querySelectorAll('.mobile-toc-content').forEach(function(node){
      node.hidden = false;
      node.classList.remove('mobile-toc-content');
    });
  }

  function ensureUi(){
    var fab = document.getElementById(fabId);
    var drawer = document.getElementById(drawerId);
    var backdrop = document.getElementById(backdropId);

    if(fab && drawer && backdrop) return { fab:fab, drawer:drawer, backdrop:backdrop };

    removeUi();

    backdrop = document.createElement('div');
    backdrop.id = backdropId;
    backdrop.className = 'mobile-toc-backdrop';
    backdrop.dataset.mobileTocUi = '1';

    fab = document.createElement('button');
    fab.id = fabId;
    fab.className = 'mobile-toc-fab';
    fab.type = 'button';
    fab.dataset.mobileTocUi = '1';
    fab.setAttribute('aria-controls', drawerId);
    fab.setAttribute('aria-expanded', 'false');
    fab.title = '打开目录';
    fab.innerHTML = '<span class="ui-icon" data-ui-icon="menu" aria-hidden="true">' +
      (window.SonglineIcons ? window.SonglineIcons.svg('menu') : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h14M5 12h14M5 17h14"/></svg>') + '</span>';

    drawer = document.createElement('section');
    drawer.id = drawerId;
    drawer.className = 'mobile-toc-drawer';
    drawer.dataset.mobileTocUi = '1';
    drawer.setAttribute('aria-label', '文章目录');
    drawer.setAttribute('aria-hidden', 'true');
    drawer.inert = true;
    drawer.innerHTML = [
      '<div class="mobile-toc-drawer-head">',
      '  <div>',
      '    <strong><!--ui-->文章目录<!--/ui--></strong>',
      '    <small data-mobile-toc-count></small>',
      '  </div>',
      '  <button type="button" class="mobile-toc-close" data-mobile-toc-close aria-label="关闭目录">×</button>',
      '</div>',
      '<label class="mobile-toc-search">',
      '  <span>搜索目录</span>',
      '  <input type="search" data-mobile-toc-search placeholder="搜索标题..." autocomplete="off">',
      '</label>',
      '<nav class="mobile-toc-list" data-mobile-toc-list></nav>'
    ].join('');

    document.body.appendChild(backdrop);
    document.body.appendChild(fab);
    document.body.appendChild(drawer);

    fab.addEventListener('click', function(event){ openDrawer(event); });
    backdrop.addEventListener('click', closeDrawer);
    drawer.querySelector('[data-mobile-toc-close]').addEventListener('click', closeDrawer);
    drawer.querySelector('[data-mobile-toc-list]').addEventListener('click', selectHeading);
    drawer.querySelector('[data-mobile-toc-search]').addEventListener('input', function(){
      renderLinks(this.value || '');
    });

    onDocumentKeydown = function(event){
      if(event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229 && document.documentElement.classList.contains('mobile-toc-open')){
        event.preventDefault();closeDrawer();
      }
    };

    return { fab:fab, drawer:drawer, backdrop:backdrop };
  }

  function markReadingTools(){
    document.documentElement.classList.add('has-mobile-reading-tools');
  }

  function unmarkReadingTools(){
    document.documentElement.classList.remove('has-mobile-reading-tools');
  }

  function openDrawer(event){
    if(!isMobile()) return;
    var ui = ensureUi();
    document.addEventListener('keydown', onDocumentKeydown);
    document.documentElement.classList.add('mobile-toc-open');
    ui.drawer.setAttribute('aria-hidden', 'false');
    ui.drawer.inert = false;
    ui.fab.setAttribute('aria-expanded', 'true');
    var input = ui.drawer.querySelector('[data-mobile-toc-search]');
    if(input){
      input.value = '';
      renderLinks('');
      window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(function(){
        // Pointer/touch browsing should not summon the on-screen keyboard.
        // Keyboard activation keeps the direct search shortcut.
        var target = event && event.detail > 0 ? ui.drawer.querySelector('[data-mobile-toc-close]') : input;
        if(target && target.isConnected && document.documentElement.classList.contains('mobile-toc-open')) target.focus({preventScroll:true});
      }, 80);
    }
  }

  function closeDrawer(){
    stopTracking();
    window.clearTimeout(focusTimer);
    document.removeEventListener('keydown', onDocumentKeydown);
    var fab = document.getElementById(fabId);
    var drawer = document.getElementById(drawerId);
    document.documentElement.classList.remove('mobile-toc-open');
    if(drawer){
      if(drawer.contains(document.activeElement) && fab) fab.focus({preventScroll:true});
      drawer.setAttribute('aria-hidden', 'true');
      drawer.inert = true;
    }
    if(fab) fab.setAttribute('aria-expanded', 'false');
  }

  function selectHeading(event){
    var link = event.target.closest('a[href^="#"]');
    if(!link) return;
    var href = link.getAttribute('href');
    var id = href.slice(1);
    try{ id = decodeURIComponent(id); }catch(error){}
    var target = id && document.getElementById(id);
    closeDrawer();
    if(!target) return;
    event.preventDefault();
    window.clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(function(){
      if(!target.isConnected) return;
      if(window.SonglineScrollToArticleHeading) window.SonglineScrollToArticleHeading(href, false);
      else target.scrollIntoView({behavior:'smooth', block:'start'});
      history.replaceState(history.state, '', href);
    }, 80);
  }

  function renderLinks(query){
    var drawer = document.getElementById(drawerId);
    if(!drawer) return;
    var q = (query || '').trim().toLowerCase();
    var list = drawer.querySelector('[data-mobile-toc-list]');
    // The source TOC remains authoritative. Create its mobile copy on first
    // opening only, then reuse the same anchors when filtering and reopening.
    if(!state.links){
      state.links = collectLinks(state.source);
      var count = drawer.querySelector('[data-mobile-toc-count]');
      if(count) uiText(count, state.links.length ? (state.links.length + ' 个标题') : '暂无目录');
    }
    if(!state.tracker && window.SonglineReading){
      state.tracker = window.SonglineReading.watchToc(list, state.links.map(function(item){ return item.link; }));
    }
    if(q === state.query) return;
    state.query = q;
    var matches = document.createDocumentFragment();
    state.links.forEach(function(item){
      if(!q || item.search.indexOf(q) !== -1) matches.appendChild(item.link);
    });
    if(matches.childNodes.length) list.replaceChildren(matches);
    else list.innerHTML = '<p class="mobile-toc-empty">没有匹配的标题</p>';
    if(state.tracker) state.tracker.reveal(!q);
  }

  function hideSource(source){
    if(!source) return;
    source.classList.add('mobile-toc-source-hidden');
    source.setAttribute('aria-hidden', 'true');
    source.dataset.mobileTocSource = '1';
    var parentAside = source.closest && source.closest('.article-toc, .toc-card, .post-toc, .reading-toc, aside.toc');
    if(parentAside && parentAside !== source){
      parentAside.classList.add('mobile-toc-source-hidden');
      parentAside.setAttribute('aria-hidden', 'true');
      parentAside.dataset.mobileTocSource = '1';
    }
  }

  function showSource(source){
    if(!source) return;
    source.classList.remove('mobile-toc-source-hidden');
    source.removeAttribute('aria-hidden');
    delete source.dataset.mobileTocSource;
    var hidden = document.querySelectorAll('[data-mobile-toc-source="1"]');
    hidden.forEach(function(node){
      node.classList.remove('mobile-toc-source-hidden');
      node.removeAttribute('aria-hidden');
      delete node.dataset.mobileTocSource;
    });
  }

  function init(root){
    root = root || document;
    cleanupLegacyToc(document);

    if(!isMobile()){
      if(state.source) showSource(state.source);
      state.source = null;
      unmarkReadingTools();
      removeUi();
      return;
    }

    var container = articleRoot(root);
    var source = findTocSource(container) || findTocSource(document);
    if(!source || !source.querySelector('a[href^="#"]:not([href="#"])')){
      if(state.source) showSource(state.source);
      state.source = null;
      unmarkReadingTools();
      removeUi();
      return;
    }

    if(state.source && state.source !== source) showSource(state.source);
    stopTracking();
    state.source = source;
    state.links = state.query = null;

    hideSource(source);
    markReadingTools();
    var ui = ensureUi();
    if(document.documentElement.classList.contains('mobile-toc-open')){
      renderLinks(ui.drawer.querySelector('[data-mobile-toc-search]').value);
    }else{
      ui.drawer.querySelector('[data-mobile-toc-list]').replaceChildren();
    }
  }

  function boot(root){
    init(root || document);
  }
  window.SonglineInitMobileToc = boot;

  if(mq && mq.addEventListener){
    mq.addEventListener('change', function(){ init(document); });
  }
  window.addEventListener('songline:page-transition-start', function(){
    removeUi();
    unmarkReadingTools();
    if(state.source) showSource(state.source);
    state.source = null;
  });
  window.addEventListener('songline:article-toc-ready', function(){ init(document); });
})();

})();
