(function(){
  function uiText(node, value){
    if(window.SonglineI18n) window.SonglineI18n.setText(node, value);
    else if(node) node.textContent = value;
  }
(function(){
  function normalize(value){
    return String(value == null ? '' : value)
      .toLowerCase()
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/[\u3000\t\r\n]+/g, ' ')
      .replace(/[，。！？、；：,.!?;:|/\\()[\]{}<>《》“”‘’`~@#$%^&*_+=-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function termsOf(q){ return normalize(q).split(' ').filter(Boolean); }

  var refreshOverlay = null;
  var refreshTimer = 0;
  function clearSearchRefresh(){
    window.clearTimeout(refreshTimer);
    window.removeEventListener('songline:page-transition-start', clearSearchRefresh);
    window.removeEventListener('pagehide', clearSearchRefresh);
    if(refreshOverlay) refreshOverlay.remove();
    refreshOverlay = null;
  }

  function showSearchRefresh(text){
    var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(reduceMotion) return;
    if(!refreshOverlay){
      refreshOverlay = document.createElement('div');
      refreshOverlay.className = 'search-refresh-overlay';
      refreshOverlay.setAttribute('aria-hidden', 'true');
      refreshOverlay.innerHTML = '<div class="search-refresh-card"><span class="search-refresh-ring"></span><span class="search-refresh-text"><!--ui-->筛选中<!--/ui--></span></div>';
      document.body.appendChild(refreshOverlay);
      window.addEventListener('songline:page-transition-start', clearSearchRefresh);
      window.addEventListener('pagehide', clearSearchRefresh);
    }
    var label = refreshOverlay.querySelector('.search-refresh-text');
    if(label) uiText(label, text || '筛选中');
    refreshOverlay.classList.add('is-active');
    window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(function(){
      refreshOverlay.classList.remove('is-active');
      // Keep the node for the 180 ms fade, even if transitionend never fires.
      refreshTimer = window.setTimeout(clearSearchRefresh, 200);
    }, 520);
  }


  function setVisible(item, show){
    if(item.hidden !== !show) item.hidden = !show;
    item.classList.toggle('search-hidden', !show);
    item.classList.toggle('is-search-filtered', !show);
    if(show){
      if(item.style.getPropertyValue('display')) item.style.removeProperty('display');
    }else if(item.style.getPropertyValue('display') !== 'none' || item.style.getPropertyPriority('display') !== 'important'){
      item.style.setProperty('display', 'none', 'important');
    }
  }

  function setEmpty(empty, visible, active){
    if(!empty) return;
    var show = active && visible === 0;
    if(empty.hidden !== !show) empty.hidden = !show;
    if(show){
      if(empty.style.getPropertyValue('display')) empty.style.removeProperty('display');
    }else if(empty.style.getPropertyValue('display') !== 'none' || empty.style.getPropertyPriority('display') !== 'important'){
      empty.style.setProperty('display', 'none', 'important');
    }
  }

  function flashEmpty(el){
    if(!el) return;
    el.classList.remove('is-search-empty');
    void el.offsetWidth;
    el.classList.add('is-search-empty');
    window.setTimeout(function(){ el.classList.remove('is-search-empty'); }, 560);
  }

  function installClearButtons(root){
    root = root || document;
    Array.from(root.querySelectorAll('input[type="search"]')).forEach(function(input){
      if(input.dataset.songlineClearBound === '1') return;
      input.dataset.songlineClearBound = '1';
      input.classList.add('has-custom-clear');

      var parent = input.parentElement;
      var field;
      if(parent && parent.classList && parent.classList.contains('songline-search-field')){
        field = parent;
      }else{
        field = document.createElement('span');
        field.className = 'songline-search-field';
        input.insertAdjacentElement('beforebegin', field);
        field.appendChild(input);
      }

      var clear = field.querySelector('.songline-search-clear');
      if(!clear){
        clear = document.createElement('button');
        clear.type = 'button';
        clear.className = 'songline-search-clear';
        clear.setAttribute('aria-label', '清空搜索');
        clear.setAttribute('data-no-page-loading', '');
        clear.innerHTML = window.SonglineIcons && window.SonglineIcons.svg ? window.SonglineIcons.svg('close') : '<svg class="ui-line-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>';
        field.appendChild(clear);
      }

      function sync(){
        clear.classList.toggle('is-visible', !!input.value);
        field.classList.toggle('has-value', !!input.value);
      }
      clear.addEventListener('click', function(e){
        e.preventDefault();
        e.stopPropagation();
        input.value = '';
        sync();
        input.dispatchEvent(new Event('search', {bubbles:true}));
        input.dispatchEvent(new Event('input', {bubbles:true}));
        input.focus();
        showSearchRefresh('已重置');
      }, true);
      input.addEventListener('input', sync);
      input.addEventListener('search', sync);
      sync();
    });
  }

  window.SonglineSearchUtils={normalize:normalize,termsOf:termsOf,showSearchRefresh:showSearchRefresh,setVisible:setVisible,setEmpty:setEmpty,flashEmpty:flashEmpty,installClearButtons:installClearButtons};
  window.SonglineSearchRefresh=showSearchRefresh;
})();

})();
