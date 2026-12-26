// 阅读页的置顶/置底按钮统一移到 body，避免被文章容器的定位和裁剪影响。
(function(){
  const STYLE_ID = 'songline-reader-floating-controls-style';
  const ARTICLE_STYLE_ID = 'songline-article-reader-style';
  const READER_SELECTOR = [
    '.article-reader',
    '.article-shell',
    '.article-layout',
    '.post-single',
    '.post-layout',
    '.md-tool-layout',
    '.md-tool-preview',
    '[data-article-renderer="songline-markdown"]'
  ].join(',');

  let boundsObserver = null;
  let bottomThreshold = 0;
  let viewportHeight = 0;
  let visibilityFrame = 0;
  const compact = window.matchMedia && window.matchMedia('(max-width: 820px), (max-width:980px) and (hover:none)');

  let assetVersion = '';
  let currentTopButton = null, currentBottomButton = null;
  try{
    const sourceURL = new URL((document.currentScript && document.currentScript.src) || '', window.location.href);
    assetVersion = sourceURL.searchParams.get('v') || '';
  }catch(e){}

  function ensureStylesheet(id, path){
    if(document.getElementById(id)) return;
    const style = document.createElement('link');
    style.id = id;
    style.rel = 'stylesheet';
    style.href = path + (assetVersion ? '?v=' + encodeURIComponent(assetVersion) : '');
    document.head.appendChild(style);
  }

  function ensureReaderStylesheets(){
    ensureStylesheet(ARTICLE_STYLE_ID, '/css/pages/content/article-reader.css');
    ensureStylesheet(STYLE_ID, '/css/pages/content/reader-floating-controls.css');
  }

  function hasReaderPage(){
    return !!document.querySelector(READER_SELECTOR);
  }

  function cleanInline(button){
    if(!button) return;
    ['left','right','top','bottom','position','transform','translate','inset','margin'].forEach(function(property){
      button.style.removeProperty(property);
    });
  }

  function pickButton(selector){
    const nodes = Array.from(document.querySelectorAll(selector));
    if(!nodes.length) return null;
    const fresh = nodes.filter(function(node){ return node.dataset.songlineFloatPortal !== '1'; });
    const chosen = fresh.length ? fresh[fresh.length - 1] : nodes[nodes.length - 1];
    nodes.forEach(function(node){ if(node !== chosen) node.remove(); });
    return chosen;
  }

  function bindButton(button, type){
    if(!button || button.dataset.songlineFloatBound === '1') return;
    button.dataset.songlineFloatBound = '1';
    button.addEventListener('click', function(event){
      event.preventDefault();
      if(type === 'top'){
        window.scrollTo({top:0, behavior:'smooth'});
        return;
      }
      // A click can precede the next ResizeObserver delivery.
      window.scrollTo({top:documentHeight(), behavior:'smooth'});
    });
  }

  function portalButton(button, type){
    if(!button) return null;
    button.dataset.songlineFloatPortal = '1';
    button.dataset.songlineFloatType = type;
    button.classList.add('songline-reading-float-button');
    cleanInline(button);
    bindButton(button, type);
    if(button.parentNode !== document.body) document.body.appendChild(button);
    return button;
  }

  function documentHeight(){
    return Math.max(document.body.scrollHeight, document.documentElement.scrollHeight, document.documentElement.offsetHeight);
  }

  function show(button, visible){
    if(button && button.isConnected && button.classList.contains('show') !== visible){
      button.classList.toggle('show', visible);
    }
  }

  function updateVisibility(){
    const y = window.scrollY || 0;
    show(currentTopButton, y > 360);
    show(currentBottomButton, y < bottomThreshold);
  }

  function measure(){
    if(!currentTopButton && !currentBottomButton) return;
    viewportHeight = window.innerHeight;
    bottomThreshold = Math.max(0, documentHeight() - viewportHeight) - 360;
    updateVisibility();
  }

  function scheduleMeasure(){
    if(visibilityFrame) return;
    visibilityFrame = window.requestAnimationFrame(function(){
      visibilityFrame = 0;
      measure();
    });
  }

  function onScroll(){
    // In modern browsers only the scroll offset changes between size reports.
    // Older engines still batch the document measurement once per frame.
    if(boundsObserver) updateVisibility();
    else scheduleMeasure();
  }

  function onResize(){
    document.documentElement.classList.toggle('has-mobile-reading-tools', !!(compact && compact.matches));
    // Content reflow is covered by ResizeObserver. A viewport-only change
    // matters here only when it moves the bottom of the visible area.
    if(!boundsObserver || viewportHeight !== window.innerHeight) scheduleMeasure();
  }

  function stopTracking(){
    if(boundsObserver) boundsObserver.disconnect();
    boundsObserver = null;
    if(visibilityFrame) window.cancelAnimationFrame(visibilityFrame);
    visibilityFrame = 0;
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('orientationchange', onResize);
  }

  function removePortaledButtons(){
    stopTracking();
    currentTopButton = currentBottomButton = null;
    document.querySelectorAll('[data-songline-float-portal="1"], .songline-reading-float-button').forEach(function(node){ node.remove(); });
    document.documentElement.classList.remove('has-reading-float-tools', 'has-mobile-reading-tools');
  }

  function normalizeFloatReadingButtons(){
    if(!hasReaderPage()){
      removePortaledButtons();
      return;
    }
    ensureReaderStylesheets();
    currentTopButton = portalButton(pickButton('.back-to-top-button'), 'top');
    currentBottomButton = portalButton(pickButton('.scroll-to-bottom-button'), 'bottom');
    if(!currentTopButton && !currentBottomButton){
      removePortaledButtons();
      return;
    }
    document.documentElement.classList.add('has-reading-float-tools');
    document.documentElement.classList.toggle('has-mobile-reading-tools', !!(compact && compact.matches));
    // Markdown previews have no visible controls until a file has been read.
    if((!currentTopButton || currentTopButton.hidden) && (!currentBottomButton || currentBottomButton.hidden)){
      stopTracking();
      return;
    }
    if(!boundsObserver && window.ResizeObserver){
      boundsObserver = new window.ResizeObserver(measure);
      boundsObserver.observe(document.body);
      boundsObserver.observe(document.documentElement);
    }
    window.addEventListener('scroll', onScroll, {passive:true});
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    measure();
  }

  window.SonglineNormalizeFloatReadingButtons = normalizeFloatReadingButtons;
  window.addEventListener('songline:page-transition-start', removePortaledButtons);
  // Managed swaps invoke the initializer after hydrating the new article.
  window.addEventListener('songline:page-swap', function(event){
    if(!event || !event.detail || !event.detail.modulesManaged) normalizeFloatReadingButtons();
  });
  window.addEventListener('pagehide', stopTracking);
  window.addEventListener('pageshow', function(event){
    if(event.persisted && (currentTopButton || currentBottomButton)) normalizeFloatReadingButtons();
  });
})();
