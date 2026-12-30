/* Shared creator navigation. Works with both / and /write deployments. */
(function(){
  'use strict';
  const header = document.querySelector('[data-admin-client-nav]');
  const musicButton = document.querySelector('[data-header-music-toggle]');
  if(musicButton){
    async function loadPlayer(open){
      try{
        if(!window.__songlineHomeMusicPlayer){
          await import('/static/music-player.js');
          window.SonglineInitHomeMusic(document.getElementById('headerMusic'));
        }
        if(open) window.__songlineHomeMusicPlayer.togglePanel();
      }catch(error){ console.warn('[home-music]', error); }
    }
    musicButton.addEventListener('click', () => loadPlayer(true));
    try{ if(localStorage.getItem('songline-home-music-position')) loadPlayer(false); }catch(e){}
  }
  const options = {signal:window.SonglineDocumentTransition?.shellSignal};
  // Login and signed-in pages share the same menu and keyboard behavior.
  function closeMenus(except){
    document.querySelectorAll('.creator-menu[open]').forEach(menu=>{
      if(menu !== except) menu.open=false;
    });
  }
  document.addEventListener('keydown',event=>{
    if(event.key !== 'Escape' || event.defaultPrevented) return;
    const menu = document.querySelector('.creator-menu[open]');
    if(menu){
      event.preventDefault();
      closeMenus();
      menu.querySelector('summary').focus();
    }
  },options);
  document.addEventListener('focusin',event=>closeMenus(event.target.closest('.creator-menu')),options);
  document.addEventListener('click',event=>closeMenus(event.target.closest('.creator-menu')),options);

  // Only a non-authorizing change marker is shared across tabs. Never post a
  // stale editor under the account that another tab just selected.
  const state = document.querySelector('[data-account-state]')?.dataset.accountState;
  if(state){
    const key = 'songline-admin-state';
    const stale = ()=>{
      try{ const latest=localStorage.getItem(key); return latest && latest!==state; }
      catch(e){ return false; }
    };
    try{ localStorage.setItem(key,state); }catch(e){}
    const refresh = ()=>{
      if(!stale()){
        document.querySelector('[data-stale-account]')?.remove();
        return;
      }
      if(!document.getElementById('article-form')?.hasUnsavedChanges?.()){
        location.replace(header?.dataset.base || location.pathname);
        return;
      }
      if(document.querySelector('[data-stale-account]')) return;
      const warning = document.createElement('div');
      warning.className = 'error';
      warning.dataset.staleAccount = '';
      warning.setAttribute('role','alert');
      const message = '账号已在其他页面切换，请先复制未保存的内容，再刷新页面。';
      warning.textContent = window.SonglineI18n?.t(message) || message;
      document.querySelector('main').prepend(warning);
      warning.scrollIntoView({block:'start'});
    };
    window.addEventListener('storage',event=>{if(event.key===key) refresh();},options);
    window.addEventListener('pageshow',event=>{if(event.persisted) refresh();},options);
    document.addEventListener('submit',event=>{
      if(stale()){
        event.preventDefault();
        event.stopImmediatePropagation();
        refresh();
      }
    },{...options,capture:true});
  }
  if (!header) return;
  document.body.classList.add('has-admin-client-nav');
  const base = new URL(header.dataset.base, location.href).pathname.replace(/\/$/, '');
  const rail = document.querySelector('.creator-rail');
  const toggle = header.querySelector('.rail-toggle');
  const root = document.documentElement;
  const mobile = window.matchMedia('(max-width:700px)');
  // The browser keeps the old document visible during a normal navigation.
  // Show feedback only while a real, non-fragment navigation is pending.
  const finish = ()=>header.removeAttribute('data-loading');
  window.navigation?.addEventListener('navigate',event=>{
    if(event.hashChange || event.downloadRequest != null || event.destination.sameDocument) return;
    header.setAttribute('data-loading','');
    event.signal.addEventListener('abort',finish,{once:true});
  },options);
  window.addEventListener('pageshow',finish,options);
  const routes = {
    '/':'home','/account':'account','/compose/projects':'projects','/compose/memories':'memories',
    '/admin/media':'media','/admin/site':'site','/admin/theme':'theme','/admin/manuscript':'manuscript',
    '/settings/manuscript':'manuscript','/admin/publication-repair':'reviews','/users/new':'users'
  };
  function sync(){
    const path = location.pathname.slice(base.length).replace(/\/$/, '') || '/';
    const panels = [...document.querySelectorAll('.admin-workspace-section')];
    const section = location.hash.slice(1) || new URLSearchParams(location.search).get('section');
    const chosen = panels.find(panel => panel.id === section) || panels[0];
    panels.forEach(panel => { panel.hidden = panel !== chosen; });
    const page = chosen?.id || routes[path] ||
      (path.startsWith('/articles/') && document.querySelector('.editor-heading a[href$="#reviews"]') ? 'reviews' : 'home');
    rail.querySelectorAll('[data-cc-page]').forEach(link => {
      const active = link.dataset.ccPage === page;
      link.classList.toggle('active',active);
      if(active) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current');
    });
  }
  sync();
  window.addEventListener('hashchange', sync, options);

  const backdrop = document.createElement('button');
  backdrop.className = 'creator-rail-backdrop';
  backdrop.type = 'button';
  backdrop.tabIndex = -1;
  backdrop.hidden = true;
  document.body.appendChild(backdrop);
  let compact = root.dataset.compactRail === '1';
  try{ compact = localStorage.getItem('songline-compact-rail') === '1'; }catch(e){}
  function setOpen(open){
    const drawer = mobile.matches && open;
    const expanded = mobile.matches ? drawer : !compact;
    const label = expanded ? (mobile.matches ? '关闭导航' : '收起导航') : '展开导航';
    root.dataset.compactRail = compact ? '1' : '0';
    document.body.classList.toggle('rail-open',drawer);
    toggle.setAttribute('aria-expanded',String(expanded));
    toggle.title = window.SonglineI18n?.t(label) || label;
    toggle.setAttribute('aria-label',toggle.title);
    backdrop.setAttribute('aria-label',window.SonglineI18n?.t('关闭导航') || '关闭导航');
    rail.inert = mobile.matches && !drawer;
    backdrop.hidden = !drawer;
    document.querySelector('main').inert = drawer;
    rail.querySelectorAll('a').forEach(link=>{
      if(!mobile.matches && compact) link.title = link.textContent.trim();
      else link.removeAttribute('title');
    });
  }
  setOpen(false);
  window.addEventListener('songline:creator-workspace',()=>{
    closeMenus();
    setOpen(false);
    sync();
  },options);
  mobile.addEventListener('change',()=>setOpen(false),options);
  window.addEventListener('songline:language-change',()=>setOpen(!backdrop.hidden),options);
  toggle.addEventListener('click',()=>{
    if(!mobile.matches){
      compact = !compact;
      try{ localStorage.setItem('songline-compact-rail',compact?'1':'0'); }catch(e){}
    }
    setOpen(backdrop.hidden);
    if(!backdrop.hidden) (rail.querySelector('[aria-current]') || rail.querySelector('a'))?.focus({preventScroll:true});
  });

  document.addEventListener('keydown',event=>{
    if(event.key==='Escape' && !event.defaultPrevented && !backdrop.hidden){
      setOpen(false);
      toggle.focus();
    }
  },options);
  document.addEventListener('click',event=>{
    const target = event.target;
    if(!backdrop.hidden && (!target.closest('.creator-rail,.rail-toggle') || target.closest('.creator-rail a'))){
      setOpen(false);
      if(target === backdrop || target.closest('.creator-rail a')) toggle.focus({preventScroll:true});
    }
  },options);
}());
