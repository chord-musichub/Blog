/* Full-document handoff between the public scene and creator center.
 * Runs in <head> so an arriving page is covered before its first paint.
 * Public floor navigation still belongs to SonglinePageTransition.
 */
(function(){
  'use strict';
  const root = document.documentElement;
  let backend = document.currentScript.hasAttribute('data-backend');
  let backendBase = document.currentScript.dataset.backendBase || '/write/';
  const key = 'songline-document-handoff';
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let busy = false;
  let recovery = 0;
  const style = document.createElement('style');
  style.textContent = `
    html.document-cover::after{content:'';position:fixed;inset:0;z-index:2147483000;background:#080c14;transform:translateY(100%);transition:transform .42s cubic-bezier(.65,0,.25,1);pointer-events:auto}
    html.document-cover.is-document-covered::after{transform:translateY(0)}
    html.document-arriving::after{transition:none;transform:translateY(0)}
    html.document-cover.is-document-revealing::after{transform:translateY(-100%);transition:transform .5s cubic-bezier(.25,.8,.25,1)}
    @media(prefers-reduced-motion:reduce){html.document-cover::after{display:none}}
  `;
  document.head.appendChild(style);

  function clear(){
    busy = false;
    clearTimeout(recovery);
    if(incoming && window.SonglineFinishSceneEntry) window.SonglineFinishSceneEntry(true);
    root.classList.remove('document-cover','document-arriving','is-document-covered','is-document-revealing');
    try { sessionStorage.removeItem(key); } catch(e) {}
  }
  function remember(url){
    try { sessionStorage.setItem(key, JSON.stringify({at:Date.now(), target:url.href, backend:!backend})); } catch(e) {}
  }
  let incoming = false;
  try {
    const mark = JSON.parse(sessionStorage.getItem(key) || 'null');
    if(mark && mark.backend === backend && Date.now()-mark.at < 15000){
      const target = new URL(mark.target);
      const sameTarget = target.pathname.replace(/\/$/,'') === location.pathname.replace(/\/$/,'');
      // /write redirects to login (or dashboard); preserve that server-side auth boundary.
      incoming = sameTarget || (backend && (target.pathname + '/').startsWith(backendBase));
    }
    sessionStorage.removeItem(key);
  } catch(e) {}
  window.__songlineDocumentArrival = incoming;
  if(incoming && !reduced) root.classList.add('document-cover','document-arriving');

  function boundedReady(task, milliseconds){
    return new Promise(resolve=>{
      const timer = setTimeout(()=>resolve(false),milliseconds);
      Promise.resolve(task).then(()=>{clearTimeout(timer);resolve(true);},()=>{clearTimeout(timer);resolve(false);});
    });
  }

  // Also recover if an arriving document never reaches DOMContentLoaded.
  if(incoming && !reduced) recovery = setTimeout(clear,18000);

  async function reveal(){
    if(!incoming || reduced) return;
    if(window.SonglineResources){
      let ready = false;
      try {
        ready = await boundedReady(window.SonglineResources.enter ? window.SonglineResources.enter() : window.SonglineResources.prepare(document),18000);
      } catch(e) {}
      if(!ready && window.SonglineFinishSceneEntry) window.SonglineFinishSceneEntry(true);
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        root.classList.add('is-document-revealing');
        setTimeout(clear,550);
      }));
      return;
    }
    const ready = [];
    if(document.readyState !== 'complete') ready.push(new Promise(resolve => window.addEventListener('load', resolve, {once:true})));
    if(document.fonts) ready.push(document.fonts.ready);
    document.querySelectorAll('img:not([loading="lazy"])').forEach(img => {
      if(img.decode) ready.push(img.decode().catch(()=>{}));
    });
    // Failed/offline assets must not leave an unclosable black screen.
    await boundedReady(Promise.allSettled(ready),6000);
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      root.classList.add('is-document-revealing');
      setTimeout(clear,550);
    }));
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded',reveal,{once:true});
  else reveal();
  window.addEventListener('pageshow',event=>{ if(event.persisted) clear(); });

  function isBackend(url){
    const writePage = (window.SonglinePageConfig || []).find(page=>page.key === 'write');
    const route = (backend ? backendBase : (writePage?.route || '/write/')).replace(/\/+$/, '');
    return url.origin === location.origin && (url.pathname === route || url.pathname.startsWith(route + '/'));
  }

  function handles(link){
    if(!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return false;
    if(link.closest('[data-no-page-transition],[data-no-page-loading]')) return false;
    let url;
    try { url = new URL(link.href,location.href); } catch(e){ return false; }
    if(!/^https?:$/.test(url.protocol)) return false;
    if(url.pathname === location.pathname && url.search === location.search && url.origin === location.origin) return false;
    const sameOrigin = url.origin === location.origin;
    const targetBackend = isBackend(url);
    // Only crossing the public/backend boundary needs a curtain.
    if(backend) return !targetBackend && (sameOrigin || link.hasAttribute('data-document-transition'));
    return targetBackend || link.hasAttribute('data-document-transition');
  }
  // The creator shell outlives each workspace. Public pages still load the
  // router only when audio needs to cross the document boundary.
  let lifetime = backend && typeof AbortController !== 'undefined' ? new AbortController() : null;
  let shellLifetime = lifetime ? new AbortController() : null;
  const navigationURL = document.currentScript.dataset.creatorNavigation;
  let session = null;
  let moduleTask;
  function router(){
    if(!moduleTask) moduleTask = import(navigationURL || '/static/music-navigation.js')
      .then(module=>session = module.createNavigation(window.SonglineDocumentTransition))
      .catch(error=>{moduleTask=null;throw error;});
    return moduleTask;
  }
  let loading = false;
  function active(){
    return !!session?.hasPublicShell || !!window.__songlineHomeMusicPlayer?.playing;
  }
  function visit(url, options={}){
    if(url.origin !== location.origin || window.top !== window.self) return false;
    if(!active() && !(options.workspace && session)) return false;
    if(!isBackend(url) && !(backend && session?.hasPublicShell)) return false;
    if(loading) return true;
    if(session) session.visit(url,options);
    else {
      loading = true;
      router().then(nav=>nav.visit(url,options)).catch(error=>{
        console.warn('[music-navigation]',error);
        if(options.body){
          document.getElementById('article-form')?.resetSubmission?.();
          window.alert('未能加载页面，请检查网络后重试。');
        }
        else location.assign(url.href);
      }).finally(()=>{loading = false;});
    }
    return true;
  }
  window.SonglineDocumentTransition = {
    handles, isBackend, visit, style,
    get backend(){return backend;},
    get signal(){return lifetime?.signal;},
    get shellSignal(){return shellLifetime?.signal;},
    switchPage(base, keepShell=false){
      if(!keepShell){
        shellLifetime?.abort();
        shellLifetime = base ? new AbortController() : null;
      }
      lifetime?.abort();
      backend = !!base;
      lifetime = backend ? new AbortController() : null;
      if(base) backendBase = base;
    }
  };
  if(navigationURL && window.top===window.self){
    // A slow/failed import never holds the first click hostage.
    router().catch(error=>console.warn('[creator-navigation]',error));
  }
  window.addEventListener('popstate',event=>{
    if(!session || !session.traverse(new URL(location.href),event.state)) return;
    event.stopImmediatePropagation();
  },true);
  document.addEventListener('submit',event=>{
    const form = event.target;
    if(!backend || !active() || event.defaultPrevented || form.method !== 'post' || form.target) return;
    // A successful control named action shadows HTMLFormElement.action.
    const url = new URL(event.submitter?.getAttribute('formaction') ?? form.getAttribute('action') ?? '', location.href);
    if(!isBackend(url)) return;
    const fields = new FormData(form, event.submitter);
    const body = form.enctype === 'multipart/form-data' ? fields : new URLSearchParams(fields);
    if(visit(url,{body,form})) event.preventDefault();
  });
  document.addEventListener('click',event=>{
    if(event.defaultPrevented || event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest && event.target.closest('a[href]');
    if(!link || link.hasAttribute('download') || (link.target && link.target !== '_self') ||
       link.closest('[data-no-page-transition],[data-no-page-loading]')) return;
    let url;
    try{ url = new URL(link.href,location.href); }catch(e){ return; }
    const changed = url.pathname !== location.pathname || url.search !== location.search;
    const workspace = backend && session?.workspaceLink(link,url);
    if(workspace && !changed && link.closest('.creator-rail,.admin-client-brand')){
      session.stay();
      // Preserve native section links, including the admin panel tabs.
      if(!url.hash && !location.hash) event.preventDefault();
      return;
    }
    if((changed || (backend && !url.hash && !link.getAttribute('href').startsWith('#'))) && visit(url,{workspace,link})){
      event.preventDefault();
      return;
    }
    if(!handles(link)) return;
    if(reduced) return;
    event.preventDefault();
    if(busy) return;
    busy = true;
    root.classList.add('document-cover');
    root.getBoundingClientRect();
    requestAnimationFrame(()=>root.classList.add('is-document-covered'));
    setTimeout(()=>{
      remember(new URL(link.href,location.href));
      location.assign(link.href);
      // Also recover after a cancelled unsaved-changes confirmation.
      recovery = setTimeout(clear,5000);
    },460);
  });
}());
