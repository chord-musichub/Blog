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
  if (!header) return;
  document.body.classList.add('has-admin-client-nav');
  const options = {signal:window.SonglineDocumentTransition?.signal};
  const base = new URL(header.dataset.base, location.href).pathname.replace(/\/$/, '');
  const path = location.pathname.slice(base.length).replace(/\/$/, '') || '/';
  function sync(){
    const section = location.hash.slice(1);
    let page = path === '/' ? 'home' :
      path === '/admin' ? (['reviews','messages','users','password-requests'].includes(section) ? section : 'reviews') :
      path === '/compose/projects' ? 'projects' : path === '/compose/memories' ? 'memories' :
      path === '/admin/media' ? 'media' : path === '/account' ? 'account' :
      path.startsWith('/users/') ? 'users' : path.startsWith('/articles/') || path === '/compose' ? 'compose' : 'settings';
    document.querySelectorAll('.admin-client-links [data-cc-page]').forEach(link => {
      const active = link.dataset.ccPage === page;
      link.classList.toggle('active', active);
      if(active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
    });
    const panels = Array.from(document.querySelectorAll('.admin-workspace-section'));
    if(panels.length){
      const chosen = panels.find(panel => panel.id === page) || panels[0];
      panels.forEach(panel => { panel.hidden = panel !== chosen; });
    }
  }
  sync();
  window.addEventListener('hashchange', sync, options);
  const toggle = document.querySelector('.rail-toggle');
  const rail = document.querySelector('.creator-rail');
  const mobile = window.matchMedia('(max-width:700px)');
  const backdrop = document.createElement('button');
  backdrop.className = 'creator-rail-backdrop';
  backdrop.type = 'button';
  backdrop.setAttribute('aria-label','关闭导航');
  backdrop.hidden = true;
  document.body.appendChild(backdrop);
  function setOpen(open){
    document.body.classList.toggle('rail-open',open);
    toggle?.setAttribute('aria-expanded',String(open));
    if(rail) rail.inert = mobile.matches && !open;
    backdrop.hidden = !mobile.matches || !open;
  }
  setOpen(false);
  mobile.addEventListener('change',()=>setOpen(false),options);
  toggle?.addEventListener('click', () => setOpen(!document.body.classList.contains('rail-open')));
  document.addEventListener('keydown', event => {
    if(event.key === 'Escape' && document.body.classList.contains('rail-open')){ setOpen(false); toggle?.focus(); }
  },options);
  document.addEventListener('click', event => {
    if(!event.target.closest('.creator-rail,.rail-toggle') || event.target.closest('.creator-rail a')){
      setOpen(false);
    }
  },options);
}());
