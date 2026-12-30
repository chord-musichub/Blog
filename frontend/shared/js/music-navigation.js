// Shared by ordinary creator links and the optional public music handoff.
// Navigation never caches a visited document or replays a form submission.
const adminScripts = new Set([
  'admin-theme', 'admin-nav', 'creator-center', 'media-admin', 'media-upload',
  'cover-cropper', 'cover-uploader', 'editor', 'editor-import', 'markdown-renderer',
  'site-settings', 'theme-settings'
].map(name=>'/static/'+name+'.js'));
const shellScripts = new Set(['/static/admin-theme.js','/static/admin-nav.js','/static/creator-center.js']);
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));

function copyAttributes(target, source){
  for(const attribute of Array.from(target.attributes)) target.removeAttribute(attribute.name);
  for(const attribute of source.attributes) target.setAttribute(attribute.name,attribute.value);
}

function loadAsset(node,signal){
  return new Promise((resolve,reject)=>{
    const finish = error=>{
      clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
      node.onload = node.onerror = null;
      if(error){ node.remove(); reject(error); }
      else resolve();
    };
    const abort = ()=>finish(signal.reason);
    const timer = setTimeout(()=>finish(new Error('Resource timed out')),10000);
    if(signal?.aborted) return abort();
    signal?.addEventListener('abort',abort,{once:true});
    node.onload = ()=>finish();
    node.onerror = ()=>finish(new Error('Resource unavailable'));
    document.head.appendChild(node);
  });
}

export function createNavigation(transition){
  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let shell, busy = false, queued, reverting = false, pendingRead;
  let current = new URL(location.href);
  let currentIndex = history.state?.creatorIndex || 0;
  let position = window.navigation?.currentEntry?.index;
  let currentState = history.state;
  const loadedScripts = new Set();
  const cancelRead = new DOMException('Workspace changed','AbortError');

  function workspaceLink(link,url){
    const header = document.querySelector('[data-admin-client-nav]');
    if(!header || !transition.isBackend(url) || link.hasAttribute('data-document-transition')) return false;
    const base = header.dataset.base;
    if(!url.pathname.startsWith(base)) return false;
    const path = url.pathname.slice(base.length);
    return /^(?:|account|settings|compose(?:\/(?:memories|projects))?|articles\/(?:new|upload|[^/]+\/edit)|admin(?:\/(?:media|theme|site|manuscript|publication-repair))?|users\/new)$/.test(path);
  }

  // A single short-lived request may bridge pointer intent and click. Never
  // speculate on forms, account changes, external links or restored history.
  let intent, hoverTimer;
  const requestKey = url=>url.pathname + url.search;
  function discardIntent(){
    clearTimeout(hoverTimer);
    if(!intent) return;
    clearTimeout(intent.timer);
    intent.controller.abort();
    intent=null;
  }
  async function request(url,body,controller){
    const response=await fetch(url,{
      credentials:'same-origin',mode:'same-origin',cache:'no-store',signal:controller.signal,
      method:body ? 'POST' : 'GET',body
    });
    const target=new URL(response.url);
    if(!response.ok || !transition.isBackend(target) || !response.headers.get('content-type')?.includes('text/html')){
      throw new Error('Unexpected creator response');
    }
    return {target, redirected:response.redirected, text:await response.text()};
  }
  function prepare(event){
    if(!transition.backend || busy || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
       event.button>0 || navigator.connection?.saveData || document.visibilityState==='hidden') return;
    const link=event.target.closest?.('.creator-rail a[href],.admin-client-brand,.dashboard-shortcuts a[href],.account-menu a[href]');
    if(!link || link.contains(event.relatedTarget) || link.target || link.hasAttribute('download')) return;
    const url=new URL(link.href);
    if(!workspaceLink(link,url) || requestKey(url)===requestKey(location)) return;
    const start=()=>{
      if(busy || !link.isConnected || intent?.key===requestKey(url)) return;
      discardIntent();
      const controller=new AbortController();
      intent={key:requestKey(url),controller,timer:setTimeout(discardIntent,1600),
        task:request(url,null,controller).catch(()=>null)};
    };
    clearTimeout(hoverTimer);
    if(event.type==='pointerover'){
      if(event.pointerType==='mouse') hoverTimer=setTimeout(start,65);
    }else start();
  }
  document.addEventListener('pointerover',prepare,{passive:true});
  document.addEventListener('pointerout',event=>{
    const link=event.target.closest?.('a');
    if(link && !link.contains(event.relatedTarget)) clearTimeout(hoverTimer);
  },{passive:true});
  document.addEventListener('pointerdown',prepare,{passive:true});
  document.addEventListener('pointercancel',discardIntent,{passive:true});
  document.addEventListener('submit',discardIntent,true);
  // Keep edits made while a slow read was still showing the previous page.
  document.addEventListener('input',event=>{
    if(event.target.closest?.('#article-form')) pendingRead?.abort(cancelRead);
  });
  window.addEventListener('pagehide',discardIntent);
  window.addEventListener('storage',event=>{
    if(event.key==='songline-admin-state'){
      discardIntent();
      pendingRead?.abort(cancelRead);
    }
  });

  // The public shell has long-lived navigation handlers. Keep its actual nodes
  // but release the outgoing scene, its listeners and its rendered content.
  function parkPublic(){
    document.querySelector('main.container')?.replaceChildren();
    shell = {
      root:root.cloneNode(false), body:document.body.cloneNode(false),
      head:document.createDocumentFragment(), content:document.createDocumentFragment()
    };
    shell.root.classList.remove('document-cover','is-document-covered');
  }

  function clearPage(keep,parking,reuse){
    const audio = document.querySelector('body > audio[data-home-music-audio]');
    for(const node of Array.from(document.head.childNodes)){
      if(node === transition.style || keep.has(node)) continue;
      if(reuse && !node.matches?.('title,link[rel="stylesheet"],script[data-workspace-asset]')) continue;
      if(parking) shell.head.appendChild(node);
      else node.remove();
    }
    for(const node of Array.from(document.body.childNodes)){
      if(node === audio || (reuse && node.matches?.('[data-admin-client-nav],.creator-rail,.creator-rail-backdrop'))) continue;
      if(parking) shell.content.appendChild(node);
      else node.remove();
    }
  }

  async function restorePublic(url,options){
    transition.switchPage(null);
    clearPage(new Set(),false);
    copyAttributes(root,shell.root);
    if(!reduced.matches) root.classList.add('document-cover','is-document-covered');
    copyAttributes(document.body,shell.body);
    document.head.appendChild(shell.head);
    document.body.appendChild(shell.content);
    shell = null;
    // The normal public router hydrates the destination and reattaches the
    // player to its header. It also owns public history and deep-link scrolling.
    await window.SonglinePageTransition.navigate(url,{
      pushState:!options.traversal, scrollY:options.state?.scrollY || 0, fromCreator:true
    });
  }

  async function openCreator(url,options){
    const prepared=!options.body && !options.traversal && intent?.key===requestKey(url) ? intent : null;
    if(prepared){
      clearTimeout(prepared.timer);
      intent=null;
    }
    discardIntent();
    const controller = prepared?.controller || new AbortController();
    if(transition.backend && !options.body && !options.traversal) pendingRead = controller;
    const timer = setTimeout(()=>controller.abort(),options.body ? 120000 : 15000);
    let doc, target;
    try{
      const result = await prepared?.task || await request(url,options.body,controller);
      target=result.target;
      if(!result.redirected) target.hash=url.hash;
      doc = new DOMParser().parseFromString(result.text,'text/html');
    }finally{
      clearTimeout(timer);
    }
    const base = doc.head.querySelector('script[data-backend]')?.dataset.backendBase;
    if(!base || !doc.querySelector('[data-admin-client-nav],body.auth-page')) throw new Error('Missing creator layout');
    const header = document.querySelector('[data-admin-client-nav]');
    const nextHeader = doc.querySelector('[data-admin-client-nav]');
    const reuse = !options.body && transition.backend && header && nextHeader &&
      header.dataset.creator===nextHeader.dataset.creator &&
      header.dataset.creatorRole===nextHeader.dataset.creatorRole &&
      header.dataset.accountState===nextHeader.dataset.accountState &&
      document.body.classList.contains('has-admin-client-nav');
    const sources = [];
    // Only load known local entry points. Never evaluate inline response text.
    for(const node of doc.querySelectorAll('script')){
      if(node.src){
        const src = new URL(node.getAttribute('src'),target);
        if(src.origin === location.origin && adminScripts.has(src.pathname) && !(reuse && shellScripts.has(src.pathname))) sources.push(src.href);
      }
      node.remove();
    }
    const sheets = new Set();
    const staged = [];
    const pending = [];
    for(const link of doc.head.querySelectorAll('link[rel="stylesheet"]')){
      const src = new URL(link.getAttribute('href'),target);
      if(src.origin !== location.origin || !src.pathname.startsWith('/static/')) continue;
      let sheet = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).find(node=>node.href===src.href);
      if(!sheet){
        sheet = document.createElement('link');
        sheet.rel = 'stylesheet';
        sheet.href = src.href;
        sheet.media = 'not all';
        staged.push(sheet);
        pending.push(loadAsset(sheet,controller.signal));
      }
      sheets.add(sheet);
    }
    // Fetch new page scripts alongside CSS, without running them against the
    // outgoing DOM. A slow first download can still be superseded by a click.
    if(reuse && pendingRead){
      for(const src of sources){
        if(loadedScripts.has(src)) continue;
        const hint = document.createElement('link');
        if(!hint.relList.supports?.('preload')) break;
        hint.rel = 'preload';
        hint.as = 'script';
        hint.href = src;
        pending.push(loadAsset(hint,controller.signal).finally(()=>hint.remove()));
      }
    }
    try{
      await Promise.all(pending);
    }catch(error){
      controller.abort();
      staged.forEach(node=>node.remove());
      throw error;
    }
    // From here on the page is committed. Only reads in preparation can be
    // superseded, never a script executing against an installed workspace.
    pendingRead = null;
    if(queued?.options.traversal || (queued && transition.backend && !options.body && !options.traversal)){
      staged.forEach(node=>node.remove());
      return;
    }
    const parking = !transition.backend;
    window.dispatchEvent(new CustomEvent('songline:page-transition-start',{detail:{from:current.pathname,to:target.pathname}}));
    if(parking){
      parkPublic();
    }
    transition.switchPage(base,reuse);
    clearPage(sheets,parking,reuse);
    if(reuse){
      nextHeader.remove();
      doc.querySelector('.creator-rail').remove();
    }
    if(parking){
      root.className = reduced.matches ? '' : 'document-cover is-document-covered';
      for(const name of ['theme','pageKind','pageSection','pageLayout','pageScene']) delete root.dataset[name];
      root.removeAttribute('style');
      root.dataset.adminTheme = window.SonglineTheme.read();
    }
    copyAttributes(document.body,doc.body);
    for(const sheet of sheets) sheet.media = 'all';
    if(reuse){
      document.body.classList.add('has-admin-client-nav');
      document.body.classList.toggle('admin-dark',root.dataset.adminTheme==='dark');
    }
    document.head.append(...doc.head.querySelectorAll(reuse?'title':'meta[charset],meta[name="viewport"],title,link[rel="icon"]'));
    document.body.append(...Array.from(doc.body.childNodes));
    if(!options.traversal || target.href !== location.href){
      const method = options.traversal || options.replace || location.href === target.href ? 'replaceState' : 'pushState';
      const creatorIndex = method === 'pushState' ? currentIndex + 1 : history.state?.creatorIndex ?? currentIndex;
      history[method]({songlineCreator:true,creatorIndex},'',target);
    }
    if(reuse) window.dispatchEvent(new Event('songline:creator-workspace'));
    else window.__songlineHomeMusicPlayer?.mount();
    window.SonglineI18n?.refresh();
    await Promise.all(sources.map(src=>{
      const script = document.createElement('script');
      script.dataset.workspaceAsset='';
      script.async = false;
      script.src = src;
      return loadAsset(script).then(()=>loadedScripts.add(src));
    }));
    window.SonglineResources?.observe(document);
    window.scrollTo({top:options.state?.scrollY || 0,behavior:'instant'});
    if(target.hash) document.getElementById(target.hash.slice(1))?.scrollIntoView();
  }

  async function visit(url,options={}){
    if(busy){
      if(queued?.options.body) return;
      if(options.traversal || (pendingRead && options.body) || (!options.body && !queued?.options.traversal)){
        queued = {url,options};
        // Only supersede an in-flight read. Never abort or replay a write.
        pendingRead?.abort();
      }
      return;
    }
    const editor = document.getElementById('article-form');
    if((!options.body || options.form?.hasAttribute('data-account-action')) && editor?.hasUnsavedChanges?.() &&
       !confirm(window.SonglineI18n?.t('文章尚未保存，确定离开吗？') || '文章尚未保存，确定离开吗？')){
      if(options.traversal){
        const delta = Number.isInteger(position) ? position - window.navigation.currentEntry.index :
          currentIndex - options.state?.creatorIndex;
        if(delta){ reverting = true; history.go(delta); }
        else history.pushState(currentState,'',current);
      }
      return;
    }
    busy = true;
    const entering = !transition.backend && transition.isBackend(url);
    const returning = transition.backend && !transition.isBackend(url);
    const header = document.querySelector('[data-admin-client-nav]');
    header?.setAttribute('data-loading','');
    options.link?.setAttribute('aria-busy','true');
    try{
      if(!options.traversal){
        if(entering) window.SonglinePageTransition.saveHistory();
        current = new URL(location.href);
        currentIndex = history.state?.creatorIndex || 0;
        history.replaceState({...history.state,creatorIndex:currentIndex,scrollY:window.scrollY},'',location.href);
      }
      if((entering || returning) && !reduced.matches){
        root.classList.add('document-cover');
        root.getBoundingClientRect();
        root.classList.add('is-document-covered');
        await wait(460);
      }
      if(returning) await restorePublic(url,options);
      else await openCreator(url,options);
      if((entering || returning) && !reduced.matches){
        root.classList.add('is-document-revealing');
        await wait(520);
      }
      current = new URL(location.href);
      currentState = history.state;
      currentIndex = currentState?.creatorIndex ?? 0;
      position = window.navigation?.currentEntry?.index;
    }catch(error){
      if(error.name==='AbortError' && (queued || pendingRead?.signal.reason===cancelRead) && !options.body) return;
      console.warn('[music-navigation]',error);
      if(options.body && options.form?.isConnected){
        editor?.resetSubmission?.();
        window.alert('无法确认提交结果，请检查网络和保存状态。');
      }else location.assign(options.body ? location.href : url.href);
    }finally{
      pendingRead = null;
      header?.removeAttribute('data-loading');
      options.link?.removeAttribute('aria-busy');
      root.classList.remove('document-cover','is-document-covered','is-document-revealing');
      busy = false;
      if(queued){
        const next = queued;
        queued = null;
        visit(next.url,next.options);
      }
    }
  }

  return {
    visit, workspaceLink,
    stay(){
      discardIntent();
      pendingRead?.abort(cancelRead);
    },
    get hasPublicShell(){return !!shell;},
    traverse(url,state){
      if(reverting){ reverting=false; return true; }
      if(!transition.backend && !transition.isBackend(url)) return false;
      if(transition.backend && url.pathname===current.pathname && url.search===current.search){
        current=url;
        position=window.navigation?.currentEntry?.index;
        return false;
      }
      visit(url,{traversal:true,state});
      return true;
    }
  };
}
